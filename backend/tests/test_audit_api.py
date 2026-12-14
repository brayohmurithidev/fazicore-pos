"""GET /audit/ is owner-only and can be filtered by date."""
from datetime import datetime, timedelta

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.audit import list_audit_logs
from app.core.database import Base
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.user import User, UserRole


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[Organization.__table__, User.__table__, AuditLog.__table__])
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme")
        s.add(org)
        await s.flush()
        admin = User(org_id=org.id, name="Admin", pin_hash="x", role=UserRole.ADMIN, is_active=True)
        mgr = User(org_id=org.id, name="Mgr", pin_hash="x", role=UserRole.MANAGER, is_active=True)
        s.add_all([admin, mgr])
        await s.flush()
        now = datetime.utcnow()
        s.add(AuditLog(org_id=org.id, user_id=admin.id, user_name="Admin", action="product.price_changed", created_at=now))
        s.add(AuditLog(org_id=org.id, user_id=admin.id, user_name="Admin", action="stock.adjusted", created_at=now - timedelta(days=10)))
        await s.commit()
        yield s, admin, mgr
    await engine.dispose()


async def _call(s, user, **kw):
    args = dict(action=None, entity_type=None, user_id=None, date_from=None, date_to=None, skip=0, limit=50)
    args.update(kw)
    return await list_audit_logs(session=s, current_user=user, **args)


@pytest.mark.asyncio
async def test_only_admin_can_read(db):
    s, admin, mgr = db
    with pytest.raises(HTTPException) as e:
        await _call(s, mgr)
    assert e.value.status_code == 403
    assert len(await _call(s, admin)) == 2


@pytest.mark.asyncio
async def test_date_filter(db):
    s, admin, _ = db
    rows = await _call(s, admin, date_from=datetime.utcnow() - timedelta(days=2))
    assert [r.action for r in rows] == ["product.price_changed"]
