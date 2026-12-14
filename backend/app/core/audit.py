from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit_log import AuditLog
from app.core.request_context import audit_extra
from app.models.user import User


async def log_action(
    session: AsyncSession,
    current_user: User,
    action: str,
    entity_type: str | None = None,
    entity_id: int | None = None,
    entity_name: str | None = None,
    details: dict | None = None,
) -> None:
    entry = AuditLog(
        org_id=current_user.org_id,
        user_id=current_user.id,
        user_name=current_user.name,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        entity_name=entity_name,
        details={**(details or {}), **audit_extra()} or None,
    )
    session.add(entry)
    # Deliberately not committing here — caller's transaction covers it.
    # If the caller doesn't commit (fire-and-forget), flush to get it written.
    await session.flush()


def diff(obj, changes: dict, skip: tuple[str, ...] = ()) -> dict:
    """{field: [old, new]} for each key in `changes` whose value differs from what `obj` holds now.

    Call it BEFORE applying the change. Values are made JSON-safe; secrets are never recorded.
    """
    out: dict = {}
    for field, new in changes.items():
        if field in skip or field in ("pin", "pin_hash", "password"):
            continue
        old = getattr(obj, field, None)
        old_s = old.value if hasattr(old, "value") else old
        new_s = new.value if hasattr(new, "value") else new
        if str(old_s) != str(new_s):
            out[field] = [_safe(old_s), _safe(new_s)]
    return out


def _safe(v):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    return str(v)
