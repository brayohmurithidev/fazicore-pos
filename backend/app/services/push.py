"""Push notifications to phones through Firebase Cloud Messaging (HTTP v1).

Off until FCM_SERVICE_ACCOUNT_B64 is set. Sending never blocks or breaks the request that caused it.
"""
import asyncio
import base64
import json
import logging
import time

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.device_token import DeviceToken
from app.models.user import User, UserRole

log = logging.getLogger(__name__)

_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_token_cache: dict = {"value": None, "exp": 0.0}
_tasks: set = set()  # keeps background sends alive until they finish


def _account() -> dict | None:
    if not settings.FCM_SERVICE_ACCOUNT_B64:
        return None
    try:
        return json.loads(base64.b64decode(settings.FCM_SERVICE_ACCOUNT_B64))
    except Exception:
        log.error("FCM_SERVICE_ACCOUNT_B64 is not valid")
        return None


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _signed_jwt(acct: dict) -> str:
    now = int(time.time())
    head = _b64url(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    claims = _b64url(json.dumps({
        "iss": acct["client_email"], "scope": _SCOPE, "aud": "https://oauth2.googleapis.com/token",
        "iat": now, "exp": now + 3600,
    }).encode())
    key = serialization.load_pem_private_key(acct["private_key"].encode(), password=None)
    sig = key.sign(f"{head}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{head}.{claims}.{_b64url(sig)}"


async def _access_token(client: httpx.AsyncClient, acct: dict) -> str:
    if _token_cache["value"] and _token_cache["exp"] > time.time() + 60:
        return _token_cache["value"]
    r = await client.post("https://oauth2.googleapis.com/token", data={
        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": _signed_jwt(acct),
    })
    r.raise_for_status()
    j = r.json()
    _token_cache.update(value=j["access_token"], exp=time.time() + int(j.get("expires_in", 3000)))
    return j["access_token"]


async def _send(tokens: list[str], title: str, body: str, data: dict[str, str]) -> str | None:
    """Sends to each phone. Returns None when all went, else a short reason (also logged)."""
    acct = _account()
    if not acct or not tokens:
        return "Push is not set up on the server" if not acct else "No phone is registered"
    problem: str | None = None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            access = await _access_token(client, acct)
            url = f"https://fcm.googleapis.com/v1/projects/{acct['project_id']}/messages:send"
            for t in tokens:
                r = await client.post(url, headers={"Authorization": f"Bearer {access}"}, json={"message": {
                    "token": t, "notification": {"title": title, "body": body}, "data": data,
                    "android": {"priority": "high"},
                }})
                if r.status_code >= 400:
                    log.warning("FCM refused a message (%s): %s", r.status_code, r.text[:200])
                    problem = f"Firebase refused it ({r.status_code}): {r.text[:160]}"
    except Exception as e:
        log.exception("Push send failed")
        problem = f"Could not reach Firebase: {type(e).__name__}"
    return problem


async def send_now(tokens: list[str], title: str, body: str) -> str | None:
    """Like notify, but waits and reports what went wrong (used by the test button)."""
    return await _send(tokens, title, body, {})


def notify(tokens: list[str], title: str, body: str, data: dict[str, str] | None = None) -> None:
    """Send in the background. Safe to call without awaiting; does nothing when push is not set up."""
    if not tokens or not settings.FCM_SERVICE_ACCOUNT_B64:
        return
    task = asyncio.create_task(_send(tokens, title, body, data or {}))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def tokens_for(
    session: AsyncSession, org_id: int, *, roles: tuple[UserRole, ...], branch_id: int | None = None,
    exclude_user_id: int | None = None,
) -> list[str]:
    """Phones of this business's people with the given roles. Admins always count (they see every branch);
    others only when they belong to `branch_id` (any branch if None)."""
    stmt = (
        select(DeviceToken.token)
        .join(User, User.id == DeviceToken.user_id)
        .where(DeviceToken.org_id == org_id, User.is_active.is_(True), User.role.in_(roles))
    )
    if branch_id is not None:
        stmt = stmt.where((User.role == UserRole.ADMIN) | (User.branch_id == branch_id))
    if exclude_user_id is not None:
        stmt = stmt.where(User.id != exclude_user_id)
    return list((await session.execute(stmt)).scalars().all())
