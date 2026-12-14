"""Remember when each business last signed in and last synced, for the platform admin's support view."""
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.request_context import audit_extra
from app.models.organization import Organization

_SYNC_EVERY = timedelta(minutes=1)  # a busy device syncs often; one write a minute is plenty


async def touch_login(session: AsyncSession, org_id: int, name: str | None) -> None:
    await session.execute(
        update(Organization).where(Organization.id == org_id).values(
            last_login_at=datetime.now(timezone.utc), last_login_name=name, last_login_source=audit_extra().get("source"),
        ).execution_options(synchronize_session=False)
    )


async def touch_sync(session: AsyncSession, org_id: int) -> None:
    now = datetime.now(timezone.utc)
    await session.execute(
        update(Organization).where(
            Organization.id == org_id,
            or_(Organization.last_sync_at.is_(None), Organization.last_sync_at < now - _SYNC_EVERY),
        ).values(last_sync_at=now, last_sync_source=audit_extra().get("source")).execution_options(synchronize_session=False)
    )
