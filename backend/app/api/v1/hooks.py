"""
Payment webhook endpoints — neutral path to satisfy Daraja's URL keyword filter.
Safaricom rejects callback URLs containing "mpesa", "safaricom", "sql", etc.

Registered paths (use these in Daraja portal):
  POST /api/v1/hooks/{org_slug}/stk          — STK Push result
  POST /api/v1/hooks/{org_slug}/c2b/validate — C2B validation (accept/reject)
  POST /api/v1/hooks/{org_slug}/c2b/confirm  — C2B confirmation (store tx)
  POST /api/v1/hooks/gateway                 — Paystack event webhook (HMAC signed)

The three M-Pesa paths above require a `?ck=<callback_key>` query param matching
the org's MpesaCredentials.callback_key — Daraja doesn't sign callbacks, so this
is what stops anyone who guesses an org_slug from POSTing a fake "payment
confirmed" event. The full URL (key included) is what GET /mpesa/credentials
returns and what gets registered via POST /mpesa/register-c2b.
"""

import json
import hashlib
import hmac
import logging
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.billing import renew_subscription
from app.core.config import settings
from app.core.database import get_session
from app.models.mpesa import (
    MpesaCredentials,
    MpesaTransaction,
    MpesaTransactionStatus,
    MpesaTransactionType,
)
from app.models.organization import Organization, OrgStatus, SubscriptionPlan
from app.models.subscription import BillingInterval, Plan, Subscription, SubscriptionStatus

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/hooks", tags=["hooks"])


# ── M-Pesa callback authentication ──────────────────────────────────────────
# Daraja does not sign callback payloads, so each org's callback URLs carry a
# random `?ck=` key (set on MpesaCredentials when first configured). Any POST
# without a matching key is rejected before it touches the database.

async def _verify_callback_key(org_slug: str, key: str | None, session: AsyncSession) -> int | None:
    """Return the org_id if `key` matches one of that org's configured callback keys,
    or the shared platform key (used by platform-initiated pushes — subscription
    upgrade / payment reminder — which have no tenant MpesaCredentials row of their own)."""
    if not key:
        return None
    org_id = await session.scalar(select(Organization.id).where(Organization.slug == org_slug))
    if not org_id:
        return None

    platform_key = settings.MPESA_PLATFORM_CALLBACK_KEY
    if platform_key and hmac.compare_digest(platform_key, key):
        return org_id

    stored_keys = (await session.scalars(
        select(MpesaCredentials.callback_key).where(MpesaCredentials.org_id == org_id)
    )).all()
    if any(stored and hmac.compare_digest(stored, key) for stored in stored_keys):
        return org_id
    return None


async def _store_c2b_transaction(
    org_id: int,
    payload: dict,
    session: AsyncSession,
    result_desc: str = "C2B payment received",
    **extra_fields,
) -> tuple[MpesaTransaction, bool]:
    """Idempotently record a C2B confirmation. Returns (transaction, created).

    Safaricom retries callback delivery on its own timeouts — without this
    check (and the matching DB unique constraint as a race-condition backstop)
    a retried confirmation would create a second row and double-credit the sale.
    """
    receipt = payload.get("TransID", "")
    existing = await session.scalar(
        select(MpesaTransaction).where(
            MpesaTransaction.org_id == org_id,
            MpesaTransaction.mpesa_receipt_number == receipt,
        )
    )
    if existing:
        logger.info("C2B callback: duplicate receipt %s for org %s ignored", receipt, org_id)
        return existing, False

    first  = payload.get("FirstName", "").strip()
    middle = payload.get("MiddleName", "").strip()
    last   = payload.get("LastName", "").strip()

    tx = MpesaTransaction(
        org_id=org_id,
        transaction_type=MpesaTransactionType.C2B,
        status=MpesaTransactionStatus.COMPLETED,
        phone=str(payload.get("MSISDN", "")),
        sender_name=" ".join(p for p in [first, middle, last] if p) or None,
        amount=float(payload.get("TransAmount", 0)),
        mpesa_receipt_number=receipt,
        result_code=0,
        result_desc=result_desc,
        raw_callback=json.dumps(payload),
        **extra_fields,
    )
    session.add(tx)
    try:
        await session.flush()
    except IntegrityError:
        # Lost a race against a concurrent delivery of the same callback.
        await session.rollback()
        existing = await session.scalar(
            select(MpesaTransaction).where(
                MpesaTransaction.org_id == org_id,
                MpesaTransaction.mpesa_receipt_number == receipt,
            )
        )
        return existing, False  # type: ignore[return-value]
    return tx, True


# ── Inbound from central billing system (Fazilabs Invoicing) ───────────────────
# The billing system POSTs here when a subscription invoice is paid or goes
# overdue. We flip org + subscription status accordingly. Body is HMAC-signed
# with BILLING_WEBHOOK_SECRET (header: X-Webhook-Signature: sha256=<hex>).

@router.post("/billing", include_in_schema=False)
async def billing_status_hook(
    request: Request,
    session: AsyncSession = Depends(get_session),
    x_webhook_signature: str | None = Header(None),
):
    raw = await request.body()

    secret = getattr(settings, "BILLING_WEBHOOK_SECRET", "")
    if secret:
        expected = "sha256=" + hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
        if not x_webhook_signature or not hmac.compare_digest(expected, x_webhook_signature):
            logger.warning("Billing webhook: bad signature")
            return {"status": "rejected", "reason": "invalid signature"}

    import json
    try:
        payload = json.loads(raw)
    except Exception:
        return {"status": "ignored", "reason": "bad json"}

    event = payload.get("event")
    external_ref = (payload.get("external_ref") or "")
    # external_ref is "pos:<org_slug>"
    org_slug = external_ref.split(":", 1)[1] if ":" in external_ref else external_ref
    if not org_slug:
        return {"status": "ignored", "reason": "no external_ref"}

    org = await session.scalar(select(Organization).where(Organization.slug == org_slug))
    if not org:
        logger.warning("Billing webhook: no org for slug %s", org_slug)
        return {"status": "ignored", "reason": "unknown org"}

    sub = await session.scalar(
        select(Subscription).where(Subscription.organization_id == org.id).limit(1)
    )

    if event == "subscription.activated":
        org.status = OrgStatus.ACTIVE
        if sub:
            sub.status = SubscriptionStatus.ACTIVE
        logger.info("Billing webhook: activated org %s", org_slug)
    elif event == "subscription.past_due":
        org.status = OrgStatus.SUSPENDED
        if sub:
            sub.status = SubscriptionStatus.PAST_DUE
        logger.info("Billing webhook: suspended org %s (past due)", org_slug)
    else:
        return {"status": "ignored", "reason": f"unhandled event {event}"}

    session.add(org)
    if sub:
        session.add(sub)
    await session.commit()
    return {"status": "ok"}


@router.post("/{org_slug}/stk", include_in_schema=False)
async def stk_hook(
    org_slug: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    ck: str | None = Query(None),
):
    org_id = await _verify_callback_key(org_slug, ck, session)
    if org_id is None:
        logger.warning("STK callback: rejected (missing/invalid key) for org_slug=%s", org_slug)
        raise HTTPException(status_code=403, detail="Invalid callback key")

    try:
        payload = await request.json()
    except Exception:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    body = payload.get("Body", {})
    stk  = body.get("stkCallback", {})
    checkout_request_id = stk.get("CheckoutRequestID")
    result_code         = stk.get("ResultCode")
    result_desc         = stk.get("ResultDesc", "")

    if not checkout_request_id:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    tx = await session.scalar(
        select(MpesaTransaction).where(
            MpesaTransaction.checkout_request_id == checkout_request_id,
            MpesaTransaction.org_id == org_id,
        )
    )

    if tx:
        tx.result_code  = result_code
        tx.result_desc  = result_desc
        tx.raw_callback = json.dumps(payload)

        if result_code == 0:
            tx.status = MpesaTransactionStatus.COMPLETED
            items = {
                item["Name"]: item.get("Value")
                for item in stk.get("CallbackMetadata", {}).get("Item", [])
            }
            tx.mpesa_receipt_number = str(items.get("MpesaReceiptNumber", ""))
            tx.phone = str(items.get("PhoneNumber", tx.phone or ""))

            if tx.account_reference and tx.account_reference.startswith("SUBSUP:"):
                await _activate_subscription(tx, session)
        else:
            tx.status = MpesaTransactionStatus.FAILED

        await session.commit()

    return {"ResultCode": "0", "ResultDesc": "Accepted"}


async def _activate_subscription(tx: MpesaTransaction, session: AsyncSession) -> None:
    """Upgrade the org's subscription after a successful SUBSUP STK payment."""
    try:
        _, plan_slug, billing_interval_str = tx.account_reference.split(":", 2)  # type: ignore[union-attr]
    except ValueError:
        return

    plan = await session.scalar(
        select(Plan).where(Plan.slug == plan_slug, Plan.is_active == True)  # noqa: E712
    )
    if not plan:
        return

    org = await session.get(Organization, tx.org_id)
    if not org:
        return

    await renew_subscription(
        session=session,
        org=org,
        plan=plan,
        billing_interval_str=billing_interval_str,
        payment_method="mpesa_stk",
        mpesa_receipt=tx.mpesa_receipt_number,
        mpesa_phone=tx.phone,
        amount_paid=float(tx.amount),
    )


@router.post("/{org_slug}/c2b/validate", include_in_schema=False)
async def c2b_validate(
    org_slug: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    ck: str | None = Query(None),
):
    """Safaricom asks permission before processing. Reject unrecognised callers."""
    org_id = await _verify_callback_key(org_slug, ck, session)
    if org_id is None:
        logger.warning("C2B validate: rejected (missing/invalid key) for org_slug=%s", org_slug)
        return {"ResultCode": "1", "ResultDesc": "Rejected"}
    return {"ResultCode": "0", "ResultDesc": "Accepted"}


@router.post("/{org_slug}/c2b/confirm", include_in_schema=False)
async def c2b_confirm(
    org_slug: str,
    request: Request,
    session: AsyncSession = Depends(get_session),
    ck: str | None = Query(None),
):
    org_id = await _verify_callback_key(org_slug, ck, session)
    if org_id is None:
        logger.warning("C2B confirm: rejected (missing/invalid key) for org_slug=%s", org_slug)
        raise HTTPException(status_code=403, detail="Invalid callback key")

    try:
        payload = await request.json()
    except Exception:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    await _store_c2b_transaction(org_id, payload, session)
    await session.commit()

    return {"ResultCode": "0", "ResultDesc": "Accepted"}


# ── Platform-level paybill callbacks ─────────────────────────────────────────
# Register these in Daraja for Fazi's own platform paybill shortcode.
# Customers pay with their shop slug as the account number to renew.

@router.post("/platform/c2b/validate", include_in_schema=False)
async def platform_c2b_validate(request: Request):
    return {"ResultCode": "0", "ResultDesc": "Accepted"}


@router.post("/platform/c2b/confirm", include_in_schema=False)
async def platform_c2b_confirm(
    request: Request,
    session: AsyncSession = Depends(get_session),
):
    """Safaricom posts here when a customer pays the platform paybill.
    BillRefNumber must match an org slug — renews that org's subscription.
    """
    try:
        payload = await request.json()
    except Exception:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    bill_ref = str(payload.get("BillRefNumber", "")).strip().lower()

    if not bill_ref:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    # Match org by slug (case-insensitive)
    org = await session.scalar(
        select(Organization).where(Organization.slug == bill_ref)
    )
    if not org:
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    # Store raw C2B transaction tied to the org — idempotent on receipt number
    # so a retried Safaricom delivery can't renew the subscription twice.
    tx, created = await _store_c2b_transaction(
        org.id,
        payload,
        session,
        result_desc="Platform C2B subscription payment",
        account_reference=f"PLATFORM_C2B:{bill_ref}",
    )
    if not created:
        await session.commit()
        return {"ResultCode": "0", "ResultDesc": "Accepted"}

    receipt = tx.mpesa_receipt_number
    amount = float(tx.amount)
    phone = tx.phone

    # Look up current plan from most-recent subscription
    from sqlalchemy.orm import selectinload  # noqa: PLC0415
    sub = await session.scalar(
        select(Subscription)
        .where(Subscription.organization_id == org.id)
        .order_by(Subscription.created_at.desc())
        .limit(1)
    )
    plan: Plan | None = None
    billing_interval_str = "monthly"
    if sub:
        plan = await session.get(Plan, sub.plan_id)
        billing_interval_str = sub.billing_interval.value

    # If no plan or free plan, try to infer from amount paid
    if plan is None or float(plan.price_monthly) == 0:
        plan = await _infer_plan_from_amount(amount, billing_interval_str, session)

    if plan:
        await renew_subscription(
            session=session,
            org=org,
            plan=plan,
            billing_interval_str=billing_interval_str,
            payment_method="mpesa_c2b",
            mpesa_receipt=receipt,
            mpesa_phone=phone,
            amount_paid=amount,
        )

    await session.commit()
    return {"ResultCode": "0", "ResultDesc": "Accepted"}


async def _infer_plan_from_amount(
    amount: float,
    billing_interval: str,
    session: AsyncSession,
) -> "Plan | None":
    """Find the plan whose price best matches the amount paid."""
    from sqlalchemy import select as _select  # noqa: PLC0415
    plans = (await session.scalars(
        _select(Plan).where(Plan.is_active == True)  # noqa: E712
    )).all()
    price_field = "price_annual" if billing_interval == "annual" else "price_monthly"
    for plan in sorted(plans, key=lambda p: abs(float(getattr(p, price_field)) - amount)):
        if float(getattr(plan, price_field)) > 0:
            return plan
    return None


# ── Paystack event webhook ────────────────────────────────────────────────────
# Register: https://dashboard.paystack.com → Settings → Webhooks
# URL: https://fazistore-api.fazilabs.com/api/v1/hooks/gateway
# Paystack signs each request with X-Paystack-Signature (sha512 HMAC of raw body).

@router.post("/gateway", include_in_schema=False)
async def paystack_webhook(
    request: Request,
    x_paystack_signature: str | None = Header(None),
    session: AsyncSession = Depends(get_session),
):
    import hmac as _hmac
    import hashlib as _hashlib

    raw = await request.body()

    paystack_secret = getattr(settings, "PAYSTACK_WEBHOOK_SECRET", None)
    if paystack_secret and x_paystack_signature:
        expected = _hmac.new(
            paystack_secret.encode(), raw, _hashlib.sha512
        ).hexdigest()
        if not _hmac.compare_digest(expected, x_paystack_signature):
            logger.warning("Paystack webhook: invalid signature")
            return {"status": "ignored"}

    try:
        payload = json.loads(raw)
    except Exception:
        return {"status": "ignored"}

    event = payload.get("event", "")
    data = payload.get("data", {})
    logger.info("Paystack webhook: %s ref=%s", event, data.get("reference"))

    if event == "charge.success":
        # Future: mark order as paid, update transaction record, etc.
        reference = data.get("reference", "")
        amount_cents = data.get("amount", 0)
        logger.info("Paystack charge.success ref=%s amount=%s", reference, amount_cents)
        if reference.startswith("SUB-"):
            # Plan purchase: never trust the payload, re-verify with Paystack and activate.
            from app.services import platform_billing as _pb
            try:
                await _pb.verify_and_apply(session, reference)
            except Exception:
                logger.exception("Plan activation from webhook failed ref=%s", reference)
                raise HTTPException(status_code=500, detail="activation failed")

    return {"status": "ok"}
