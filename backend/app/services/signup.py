"""Self-serve signup: phone OTP, abuse limits, and creating a trial org.

Flow: request_otp -> verify_otp (returns a one-time signup token) -> complete_signup.
OTP state lives in Redis (short TTL); the one-trial-per-phone rule lives in the
trial_claims table so it survives Redis flushes.
"""
import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.presets import preset_for
from app.core.security import create_access_token, create_refresh_token, hash_password
from app.models.branch import Branch
from app.models.category import Category
from app.models.organization import Organization, OrgStatus, OrgType, SubscriptionPlan
from app.models.subscription import BillingInterval, Plan, Subscription, SubscriptionStatus
from app.models.trial_claim import TrialClaim
from app.models.user import User, UserRole
from app.services.sms import SmsError, normalize_msisdn, send_sms

logger = logging.getLogger(__name__)

OTP_TTL = 10 * 60
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_GAP = 45  # seconds between codes to one phone
PHONE_PER_HOUR = 3
IP_PER_HOUR = 10
TOKEN_TTL = 30 * 60


class SignupError(Exception):
    def __init__(self, status_code: int, detail: str):
        self.status_code, self.detail = status_code, detail
        super().__init__(detail)


def _h(value: str) -> str:
    """Peppered hash so stored identifiers are useless if the database leaks."""
    return hmac.new(settings.SECRET_KEY.encode(), value.encode(), hashlib.sha256).hexdigest()


async def _hit(redis, key: str, limit: int, window: int) -> bool:
    """Count one event; True while still under the limit."""
    n = await redis.incr(key)
    if n == 1:
        await redis.expire(key, window)
    return n <= limit


async def request_otp(session: AsyncSession, redis, phone: str, ip: str) -> int:
    if not settings.SIGNUP_ENABLED:
        raise SignupError(503, "Signup is temporarily unavailable")
    try:
        msisdn = normalize_msisdn(phone)
    except SmsError:
        raise SignupError(422, "Enter a valid phone number") from None
    ph = _h(msisdn)

    if await session.scalar(select(TrialClaim.id).where(TrialClaim.phone_hash == ph)):
        raise SignupError(409, "This number already has an account. Sign in instead.")
    if not await _hit(redis, f"su:ip:{ip}", IP_PER_HOUR, 3600):
        raise SignupError(429, "Too many attempts. Try again later.")
    if not await redis.set(f"su:gap:{ph}", "1", nx=True, ex=OTP_RESEND_GAP):
        raise SignupError(429, f"Wait {OTP_RESEND_GAP} seconds before asking for another code.")
    if not await _hit(redis, f"su:ph:{ph}", PHONE_PER_HOUR, 3600):
        raise SignupError(429, "Too many codes sent to this number. Try again in an hour.")

    code = f"{secrets.randbelow(10**6):06d}"
    await redis.set(f"su:otp:{ph}", json.dumps({"h": _h(code), "a": 0}), ex=OTP_TTL)
    res = await send_sms(msisdn, f"Your Fazistore code is {code}. It expires in 10 minutes.")
    if not res.ok:
        await redis.delete(f"su:otp:{ph}", f"su:gap:{ph}")
        raise SignupError(502, "Could not send the SMS. Check the number and try again.")
    return OTP_TTL


async def verify_otp(redis, phone: str, code: str) -> str:
    try:
        ph = _h(normalize_msisdn(phone))
    except SmsError:
        raise SignupError(422, "Enter a valid phone number") from None
    raw = await redis.get(f"su:otp:{ph}")
    if not raw:
        raise SignupError(400, "That code has expired. Ask for a new one.")
    st = json.loads(raw)
    if st["a"] >= OTP_MAX_ATTEMPTS:
        await redis.delete(f"su:otp:{ph}")
        raise SignupError(429, "Too many wrong codes. Ask for a new one.")
    if not hmac.compare_digest(st["h"], _h(code.strip())):
        st["a"] += 1
        ttl = await redis.ttl(f"su:otp:{ph}")
        await redis.set(f"su:otp:{ph}", json.dumps(st), ex=max(ttl, 1))
        raise SignupError(400, "Wrong code.")
    await redis.delete(f"su:otp:{ph}")
    token = secrets.token_urlsafe(32)
    await redis.set(f"su:tok:{_h(token)}", ph, ex=TOKEN_TTL)
    return token


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "shop"
    return base


async def _unique_slug(session: AsyncSession, name: str) -> str:
    base = _slugify(name)
    for i in range(12):
        slug = base if i == 0 else f"{base}-{secrets.token_hex(2)}"
        if not await session.scalar(select(Organization.id).where(Organization.slug == slug)):
            return slug
    return f"{base}-{secrets.token_hex(4)}"


async def complete_signup(
    session: AsyncSession,
    redis,
    *,
    signup_token: str,
    phone: str,
    business_name: str,
    business_type: OrgType,
    owner_name: str,
    pin: str,
    device_id: str | None,
) -> dict:
    ph = _h(normalize_msisdn(phone))
    key = f"su:tok:{_h(signup_token)}"
    if (await redis.get(key)) != ph:
        raise SignupError(400, "Your verification expired. Start again.")
    dh = _h(device_id) if device_id else None
    if dh:
        used = await session.scalar(select(func.count()).select_from(TrialClaim).where(TrialClaim.device_hash == dh))
        if (used or 0) >= settings.SIGNUP_MAX_TRIALS_PER_DEVICE:
            raise SignupError(409, "This device has already been used for free trials. Contact support.")

    plan = await session.scalar(select(Plan).where(Plan.slug == settings.SIGNUP_TRIAL_PLAN_SLUG, Plan.is_active.is_(True)))
    if not plan:
        raise SignupError(503, "Signup is not configured yet. Please contact support.")

    preset = preset_for(business_type)
    now = datetime.now(UTC)
    # The trial clock starts at the first sale (services.trial). Until then the
    # subscription end is only an upper bound.
    upper_bound = now + timedelta(days=settings.TRIAL_IDLE_DAYS + (plan.trial_days or 14))

    org = Organization(
        name=business_name.strip(),
        slug=await _unique_slug(session, business_name),
        type=business_type,
        status=OrgStatus.TRIAL,
        phone=normalize_msisdn(phone),
        country="Kenya",
        max_users=plan.max_users,
        max_products=plan.max_products,
        max_branches=plan.max_branches,
        trial_ends_at=None,
        custom_units=list(preset.units),
    )
    try:
        org.plan = SubscriptionPlan(plan.slug)
    except ValueError:
        pass
    session.add(org)
    await session.flush()

    branch = Branch(org_id=org.id, name="Main", phone=org.phone)
    session.add(branch)
    await session.flush()
    session.add_all(
        Category(org_id=org.id, name=n, sort_order=i) for i, n in enumerate(preset.categories)
    )
    owner = User(
        org_id=org.id, name=owner_name.strip(), pin_hash=hash_password(pin),
        role=UserRole.ADMIN, branch_id=branch.id,
    )
    session.add(owner)
    session.add(Subscription(
        organization_id=org.id, plan_id=plan.id, status=SubscriptionStatus.TRIALING,
        billing_interval=BillingInterval.MONTHLY, current_period_start=now,
        current_period_end=upper_bound, billing_phone=org.phone,
    ))
    session.add(TrialClaim(phone_hash=ph, device_hash=dh, org_id=org.id))
    await session.flush()
    await redis.delete(key)

    # Text the owner the business code they will need to sign in on any other
    # device. Best effort: signup has already succeeded if this fails.
    try:
        res = await send_sms(
            org.phone,
            f"Welcome to Fazistore, {owner.name.split()[0]}! Your business code is {org.slug}. "
            "You need it to sign in on any device. Keep this message.",
        )
        if not res.ok:
            logger.warning("Welcome SMS not sent for org %s", org.id)
    except Exception:  # noqa: BLE001
        logger.exception("Welcome SMS failed for org %s", org.id)

    extra = {"org_id": org.id, "role": owner.role}
    return {
        "org": org, "branch": branch, "user_id": owner.id,
        "access_token": create_access_token(subject=owner.id, extra=extra),
        "refresh_token": create_refresh_token(subject=owner.id),
        "preset": {"units": list(preset.units), "categories": list(preset.categories), "scanner_mode": preset.scanner_mode},
    }
