"""PIN lockout and the owner's SMS PIN reset.

Wrong PINs: 5 misses lock that person for 15 minutes (counted in Redis, so no migration).
Reset: only an admin can reset their own PIN by SMS (a code to the business phone on file);
anyone else asks their admin, who can already set a new PIN for them.
"""
import hashlib
import hmac
import json
import logging
import secrets

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.redis import get_redis
from app.core.security import hash_password
from app.core.request_context import audit_extra
from app.models.audit_log import AuditLog
from app.models.user import User, UserRole
from app.repositories.organization import OrganizationRepository
from app.repositories.user import UserRepository
from app.services.sms import SmsError, normalize_msisdn, send_sms

log = logging.getLogger(__name__)

MAX_FAILS = 5
LOCK_SECONDS = 15 * 60
RESET_TTL = 10 * 60
RESET_MAX_TRIES = 5
RESET_GAP = 60
RESET_PER_HOUR = 3


def _h(value: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), value.encode(), hashlib.sha256).hexdigest()


async def _redis():
    try:
        return await get_redis()
    except Exception:  # pragma: no cover - never block sign-in because Redis is down
        log.exception("Redis unavailable for PIN lockout")
        return None


async def assert_not_locked(user_id: int, redis=None) -> None:
    r = redis or await _redis()
    if r is None:
        return
    try:
        if await r.get(f"pin:lock:{user_id}"):
            left = max(1, -(-(await r.ttl(f"pin:lock:{user_id}")) // 60))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many wrong PINs. Try again in {left} minute{'s' if left != 1 else ''}.",
            )
    except HTTPException:
        raise
    except Exception:  # pragma: no cover
        log.exception("PIN lock check failed")


async def record_failure(session: AsyncSession, user: User | None, user_id: int, org_id: int | None, redis=None) -> int:
    """Count a wrong PIN; returns how many tries are left (0 = now locked)."""
    r = redis or await _redis()
    if r is None:
        return MAX_FAILS
    try:
        n = await r.incr(f"pin:fail:{user_id}")
        if user is not None and org_id is not None and n < MAX_FAILS:
            session.add(AuditLog(
                org_id=org_id, user_id=user.id, user_name=user.name, action="auth.login_failed",
                entity_type="user", entity_id=user.id, entity_name=user.name,
                details={"tries_left": MAX_FAILS - n, **audit_extra()},
            ))
            await session.commit()  # the request is about to fail with 401, which would roll this back
        if n == 1:
            await r.expire(f"pin:fail:{user_id}", LOCK_SECONDS)
        if n >= MAX_FAILS:
            await r.set(f"pin:lock:{user_id}", "1", ex=LOCK_SECONDS)
            await r.delete(f"pin:fail:{user_id}")
            if user is not None and org_id is not None:
                session.add(AuditLog(
                    org_id=org_id, user_id=user.id, user_name=user.name, action="user.locked_out",
                    entity_type="user", entity_id=user.id, entity_name=user.name,
                    details={"reason": f"{MAX_FAILS} wrong PINs", "minutes": LOCK_SECONDS // 60, **audit_extra()},
                ))
                await session.commit()
            return 0
        return MAX_FAILS - n
    except Exception:  # pragma: no cover
        log.exception("PIN failure count failed")
        return MAX_FAILS


async def clear_failures(user_id: int, redis=None) -> None:
    r = redis or await _redis()
    if r is None:
        return
    try:
        await r.delete(f"pin:fail:{user_id}", f"pin:lock:{user_id}")
    except Exception:  # pragma: no cover
        log.exception("PIN failure clear failed")


def wrong_pin_detail(left: int) -> str:
    if left <= 0:
        return f"Too many wrong PINs. Try again in {LOCK_SECONDS // 60} minutes."
    return f"Wrong PIN. {left} {'try' if left == 1 else 'tries'} left."


# ── SMS reset (admins only) ────────────────────────────────────────────────

class ResetError(Exception):
    def __init__(self, status_code: int, detail: str):
        self.status_code, self.detail = status_code, detail
        super().__init__(detail)


def _mask(msisdn: str) -> str:
    return f"{msisdn[:4]}••••{msisdn[-3:]}"


async def _admin_and_phone(session: AsyncSession, org_slug: str, user_id: int):
    org = await OrganizationRepository(session).get_by_slug(org_slug)
    user = await UserRepository(session).get(user_id)
    if not org or not org.is_active or not user or user.org_id != org.id or not user.is_active:
        raise ResetError(404, "Account not found")
    if user.role != UserRole.ADMIN:
        raise ResetError(403, "Ask your admin to set a new PIN for you.")
    if not org.phone:
        raise ResetError(409, "No phone number is saved for this business. Contact Fazilabs support.")
    try:
        msisdn = normalize_msisdn(org.phone)
    except SmsError:
        raise ResetError(409, "The saved business phone number is not valid. Contact Fazilabs support.")
    return org, user, msisdn


async def request_reset(session: AsyncSession, redis, org_slug: str, user_id: int) -> dict:
    org, user, msisdn = await _admin_and_phone(session, org_slug, user_id)
    if not await redis.set(f"pin:rgap:{user.id}", "1", nx=True, ex=RESET_GAP):
        raise ResetError(429, f"Wait {RESET_GAP} seconds before asking for another code.")
    n = await redis.incr(f"pin:rhr:{user.id}")
    if n == 1:
        await redis.expire(f"pin:rhr:{user.id}", 3600)
    if n > RESET_PER_HOUR:
        raise ResetError(429, "Too many reset requests. Try again in an hour.")
    code = f"{secrets.randbelow(1_000_000):06d}"
    await redis.set(f"pin:reset:{user.id}", json.dumps({"h": _h(code), "a": 0}), ex=RESET_TTL)
    res = await send_sms(msisdn, f"Fazistore PIN reset code: {code}. It expires in 10 minutes. Not you? Ignore this.")
    if not res.ok:
        await redis.delete(f"pin:reset:{user.id}", f"pin:rgap:{user.id}")
        raise ResetError(502, "Could not send the SMS. Try again shortly.")
    return {"sent_to": _mask(msisdn), "expires_in": RESET_TTL}


async def confirm_reset(session: AsyncSession, redis, org_slug: str, user_id: int, code: str, new_pin: str) -> None:
    org, user, _ = await _admin_and_phone(session, org_slug, user_id)
    if not new_pin.isdigit() or len(new_pin) < 4:
        raise ResetError(400, "PIN must be at least 4 digits")
    raw = await redis.get(f"pin:reset:{user.id}")
    if not raw:
        raise ResetError(400, "That code has expired. Ask for a new one.")
    st = json.loads(raw)
    if st["a"] >= RESET_MAX_TRIES:
        await redis.delete(f"pin:reset:{user.id}")
        raise ResetError(429, "Too many wrong codes. Ask for a new one.")
    if not hmac.compare_digest(st["h"], _h(code.strip())):
        st["a"] += 1
        await redis.set(f"pin:reset:{user.id}", json.dumps(st), ex=max(await redis.ttl(f"pin:reset:{user.id}"), 1))
        raise ResetError(400, "That code is not right.")
    await redis.delete(f"pin:reset:{user.id}")
    user.pin_hash = hash_password(new_pin)
    session.add(AuditLog(
        org_id=org.id, user_id=user.id, user_name=user.name, action="user.pin_reset",
        entity_type="user", entity_id=user.id, entity_name=user.name, details={"how": "sms code to business phone"},
    ))
    await session.commit()
    await clear_failures(user.id, redis)
