"""The owner's role permissions (Settings > Permissions) are enforced on the server."""
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1 import reports as reports_api
from app.core.database import Base
from app.core.permissions import org_allows, require_permission
from app.models.branch import Branch
from app.models.organization import Organization
from app.models.user import User, UserRole


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[Organization.__table__, Branch.__table__, User.__table__])
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme")
        s.add(org)
        await s.flush()
        users = {
            r: User(org_id=org.id, name=r, pin_hash="x", role=role, is_active=True)
            for r, role in [("admin", UserRole.ADMIN), ("manager", UserRole.MANAGER),
                            ("cashier", UserRole.CASHIER), ("stock", UserRole.STOCK)]
        }
        s.add_all(users.values())
        await s.commit()
        yield s, org, users
    await engine.dispose()


@pytest.mark.asyncio
async def test_defaults_match_todays_behaviour(db):
    s, _, u = db
    assert await org_allows(s, u["manager"], "delete_sales")
    assert await org_allows(s, u["manager"], "edit_prices")
    assert await org_allows(s, u["cashier"], "process_sales")
    assert not await org_allows(s, u["cashier"], "edit_prices")
    assert not await org_allows(s, u["stock"], "process_sales")


@pytest.mark.asyncio
async def test_owner_toggles_apply_but_admin_is_never_locked_out(db):
    s, org, u = db
    org.permissions = {"manager": {"delete_sales": False, "view_reports": False}, "cashier": {"process_sales": False}}
    await s.commit()
    assert not await org_allows(s, u["manager"], "delete_sales")
    assert await org_allows(s, u["manager"], "edit_prices")  # untouched key keeps default
    assert not await org_allows(s, u["cashier"], "process_sales")
    assert await org_allows(s, u["admin"], "delete_sales")
    with pytest.raises(HTTPException) as e:
        await require_permission(s, u["manager"], "delete_sales", "off")
    assert e.value.status_code == 403


@pytest.mark.asyncio
async def test_reports_can_be_switched_off_for_managers(db):
    s, org, u = db
    await reports_api._require_manager(s, u["manager"])  # allowed by default
    org.permissions = {"manager": {"view_reports": False}}
    await s.commit()
    with pytest.raises(HTTPException):
        await reports_api._require_manager(s, u["manager"])
    await reports_api._require_manager(s, u["admin"])
