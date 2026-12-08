"""Charge shops for Fazistore plans through Fazilabs' own Paystack account.

Flow: checkout() -> shop pays on Paystack -> verify (poll) or webhook -> activate_paid_plan().
Never trust a client or webhook payload: activation always re-verifies the reference
with Paystack and checks the amount against the plan's price in our database.
"""
import logging
import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.billing import create_invoice
from app.core.config import settings
from app.models.organization import Organization, OrgStatus
from app.models.invoice import InvoiceStatus, SubscriptionInvoice
from app.models.subscription import BillingInterval, Plan, Subscription, SubscriptionStatus
from app.services.paystack import PAYSTACK_BASE

logger = logging.getLogger(__name__)

REF_PREFIX = "SUB-"


class BillingError(Exception):
    pass


def new_reference(org_id: int) -> str:
    return f"{REF_PREFIX}{org_id}-{uuid.uuid4().hex[:10].upper()}"


def price_for(plan: Plan, interval: str) -> int:
    """Whole KES for the interval; 0 means the plan is not purchasable."""
    return int(plan.price_annual if interval == "annual" else plan.price_monthly)


def period_days(interval: str) -> int:
    return 365 if interval == "annual" else 30


def _hdrs() -> dict[str, str]:
    if not settings.PAYSTACK_PLATFORM_SECRET_KEY:
        raise BillingError("Online billing is not configured")
    return {"Authorization": f"Bearer {settings.PAYSTACK_PLATFORM_SECRET_KEY}"}


async def start_checkout(org: Organization, email: str, plan: Plan, interval: str,
                         callback_url: str | None = None) -> dict:
    amount = price_for(plan, interval)
    if amount <= 0:
        raise BillingError("This plan cannot be purchased online")
    ref = new_reference(org.id)
    body = {
        "email": email, "amount": amount * 100, "currency": "KES", "reference": ref,
        "metadata": {"org_id": org.id, "plan_slug": plan.slug, "interval": interval},
    }
    if callback_url:
        body["callback_url"] = callback_url
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.post(f"{PAYSTACK_BASE}/transaction/initialize", json=body, headers=_hdrs())
        r.raise_for_status()
        data = r.json()["data"]
    return {"reference": ref, "authorization_url": data["authorization_url"], "amount": amount}


async def _paystack_verify(reference: str) -> dict:
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.get(f"{PAYSTACK_BASE}/transaction/verify/{reference}", headers=_hdrs())
        r.raise_for_status()
        return r.json()["data"]


async def apply_verified_payment(session: AsyncSession, reference: str, data: dict) -> str:
    """Activate the plan for a verified Paystack transaction. Idempotent per reference.

    Returns 'activated', 'already_applied', 'failed' (declined or rejected) or 'not_paid'
    (still pending or abandoned). Raises BillingError on a
    reference that doesn't match what we sold (wrong org/plan/amount).
    """
    if data.get("status") == "failed":
        return "failed"
    if data.get("status") != "success":
        return "not_paid"
    meta = data.get("metadata") or {}
    try:
        org_id = int(meta["org_id"])
        plan_slug, interval = str(meta["plan_slug"]), str(meta["interval"])
    except (KeyError, TypeError, ValueError) as exc:
        raise BillingError("Transaction has no plan details") from exc
    if not reference.startswith(f"{REF_PREFIX}{org_id}-") or interval not in ("monthly", "annual"):
        raise BillingError("Reference does not match the organization")

    note = f"paystack:{reference}"
    done = await session.scalar(select(SubscriptionInvoice.id).where(SubscriptionInvoice.notes == note))
    if done:
        return "already_applied"

    plan = await session.scalar(select(Plan).where(Plan.slug == plan_slug))
    org = await session.get(Organization, org_id)
    if not plan or not org:
        raise BillingError("Plan or organization not found")
    expected = price_for(plan, interval) * 100
    if int(data.get("amount", 0)) != expected or data.get("currency", "KES") != "KES":
        raise BillingError(f"Amount mismatch: paid {data.get('amount')}, expected {expected}")

    now = datetime.now(UTC)
    sub = await session.scalar(select(Subscription).where(Subscription.organization_id == org_id).limit(1))
    # Paying early extends the current period instead of throwing away paid time.
    start = now
    if sub and sub.status == SubscriptionStatus.ACTIVE and sub.plan_id == plan.id \
            and sub.current_period_end and sub.current_period_end > now:
        start = sub.current_period_end
    end = start + timedelta(days=period_days(interval))
    if sub:
        sub.plan_id, sub.status = plan.id, SubscriptionStatus.ACTIVE
        sub.billing_interval = BillingInterval(interval)
        sub.current_period_start, sub.current_period_end = start, end
    else:
        sub = Subscription(organization_id=org_id, plan_id=plan.id, status=SubscriptionStatus.ACTIVE,
                           billing_interval=BillingInterval(interval),
                           current_period_start=start, current_period_end=end)
        session.add(sub)
    sub.last_payment_at, sub.last_payment_amount = now, expected // 100
    org.status = OrgStatus.ACTIVE
    org.trial_ends_at = None
    org.max_users, org.max_products, org.max_branches = plan.max_users, plan.max_products, plan.max_branches
    await session.flush()
    await create_invoice(
        session=session, org_id=org_id, subscription_id=sub.id, plan=plan, billing_interval=interval,
        period_start=start, period_end=end, status=InvoiceStatus.PAID, paid_at=now,
        payment_method="paystack", notes=note,
    )
    await session.commit()
    logger.info("Plan activated org=%s plan=%s interval=%s ref=%s", org_id, plan_slug, interval, reference)
    return "activated"


async def verify_and_apply(session: AsyncSession, reference: str) -> str:
    if not reference.startswith(REF_PREFIX):
        raise BillingError("Not a subscription reference")
    return await apply_verified_payment(session, reference, await _paystack_verify(reference))
