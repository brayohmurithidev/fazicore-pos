"""Wrong-PIN lockout and the admin SMS PIN reset."""
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.core.database import Base
from app.core.security import hash_password, verify_password
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.user import User, UserRole
from app.services import pin_security as ps
from app.services.sms.base import SmsResult
from tests.test_signup import FakeRedis


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[Organization.__table__, User.__table__, AuditLog.__table__])
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        org = Organization(name="Acme", slug="acme", phone="0712345678")
        s.add(org)
        await s.flush()
        admin = User(org_id=org.id, name="Owner", pin_hash=hash_password("1234"), role=UserRole.ADMIN, is_active=True)
        cashier = User(org_id=org.id, name="Cash", pin_hash=hash_password("1111"), role=UserRole.CASHIER, is_active=True)
        s.add_all([admin, cashier])
        await s.commit()
        yield s, org, admin, cashier
    await engine.dispose()


@pytest.fixture
def sms(monkeypatch):
    sent = []

    async def fake(to, message):
        sent.append((to, message))
        return SmsResult(True, "fake")

    monkeypatch.setattr(ps, "send_sms", fake)
    return sent


@pytest.mark.asyncio
async def test_five_wrong_pins_lock_then_success_clears(db):
    s, org, admin, _ = db
    r = FakeRedis()
    lefts = [await ps.record_failure(s, admin, admin.id, org.id, redis=r) for _ in range(4)]
    assert lefts == [4, 3, 2, 1]
    assert await ps.record_failure(s, admin, admin.id, org.id, redis=r) == 0
    with pytest.raises(HTTPException) as e:
        await ps.assert_not_locked(admin.id, redis=r)
    assert e.value.status_code == 429
    logs = (await s.execute(select(AuditLog))).scalars().all()
    assert [l.action for l in logs] == ["auth.login_failed"] * 4 + ["user.locked_out"]
    await ps.clear_failures(admin.id, redis=r)
    await ps.assert_not_locked(admin.id, redis=r)


@pytest.mark.asyncio
async def test_admin_reset_by_sms_code(db, sms):
    s, org, admin, _ = db
    r = FakeRedis()
    res = await ps.request_reset(s, r, "acme", admin.id)
    assert res["sent_to"].endswith("678")
    code = sms[-1][1].split("code: ")[1][:6]
    with pytest.raises(ps.ResetError):
        await ps.confirm_reset(s, r, "acme", admin.id, "000000" if code != "000000" else "111111", "5678")
    await ps.confirm_reset(s, r, "acme", admin.id, code, "5678")
    await s.refresh(admin)
    assert verify_password("5678", admin.pin_hash)
    # the code works once only
    with pytest.raises(ps.ResetError):
        await ps.confirm_reset(s, r, "acme", admin.id, code, "9999")
    logs = (await s.execute(select(AuditLog))).scalars().all()
    assert "user.pin_reset" in [l.action for l in logs]


@pytest.mark.asyncio
async def test_only_admins_reset_by_sms(db, sms):
    s, _, _, cashier = db
    with pytest.raises(ps.ResetError) as e:
        await ps.request_reset(s, FakeRedis(), "acme", cashier.id)
    assert e.value.status_code == 403
    assert sms == []


@pytest.mark.asyncio
async def test_each_wrong_pin_is_audited_with_where_it_came_from(db):
    from app.core.request_context import set_client
    s, org, admin, _ = db
    set_client("phone", "41.1.2.3")
    r = FakeRedis()
    left = await ps.record_failure(s, admin, admin.id, org.id, redis=r)
    assert left == 4
    row = (await s.execute(select(AuditLog).where(AuditLog.action == "auth.login_failed"))).scalar_one()
    assert row.user_name == "Owner"
    assert row.details == {"tries_left": 4, "source": "phone", "ip": "41.1.2.3"}
    set_client(None, None)
