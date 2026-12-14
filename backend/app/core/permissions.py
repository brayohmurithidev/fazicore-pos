"""Owner-configurable role permissions (Settings > Permissions).

Admins can always do everything. For the other roles the org's saved matrix is merged over the
defaults, so a key the owner never touched keeps its default.
"""
from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization import Organization
from app.models.user import User


async def org_allows(session: AsyncSession, user: User, key: str) -> bool:
    role = user.role.value
    if role == "admin":
        return True
    from app.api.v1.org import DEFAULT_PERMISSIONS  # lazy: org.py imports from core

    org = await session.get(Organization, user.org_id)
    saved = (org.permissions or {}) if org else {}
    merged = {**DEFAULT_PERMISSIONS.get(role, {}), **(saved.get(role) or {})}
    return bool(merged.get(key, False))


async def require_permission(session: AsyncSession, user: User, key: str, detail: str) -> None:
    if not await org_allows(session, user, key):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
