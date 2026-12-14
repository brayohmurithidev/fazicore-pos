"""Closed branch: its staff cannot sign in and stop using plan slots; reopening re-checks limits."""
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import selectinload
from sqlalchemy import select

from app.api.v1 import branches as branches_api
from app.core.branch_scope import seat_count
from app.core.database import Base
from app.models.branch import Branch
from app.models.organization import Organization
from app.models.user import User, UserRole
from app.schemas.branch import BranchUpdate


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[Organization.__table__, Branch.__table__, User.__table__])
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme", max_users=3, max_branches=2)
        s.add(org)
        await s.flush()
        main = Branch(org_id=org.id, name="Main", is_active=True, status="active")
        kayole = Branch(org_id=org.id, name="Kayole", is_active=True, status="active")
        s.add_all([main, kayole])
        await s.flush()
        admin = User(org_id=org.id, name="Admin", pin_hash="x", role=UserRole.ADMIN, is_active=True)
        a = User(org_id=org.id, name="A", pin_hash="x", role=UserRole.CASHIER, branch_id=kayole.id, is_active=True)
        b = User(org_id=org.id, name="B", pin_hash="x", role=UserRole.CASHIER, branch_id=kayole.id, is_active=True)
        s.add_all([admin, a, b])
        await s.commit()
        yield s, org, main, kayole, admin
    await engine.dispose()


async def _reload(s, uid):
    return (await s.execute(select(User).options(selectinload(User.branch)).where(User.id == uid))).scalar_one()


@pytest.mark.asyncio
async def test_closed_branch_frees_seats_and_blocks_staff(db):
    s, org, main, kayole, admin = db
    assert await seat_count(s, org.id) == 3
    kayole.is_active = False
    await s.commit()
    assert await seat_count(s, org.id) == 1  # only the admin
    u = (await s.execute(select(User).options(selectinload(User.branch)).where(User.name == "A"))).scalar_one()
    assert u.branch_closed is True


@pytest.mark.asyncio
async def test_reopen_rechecks_user_limit(db):
    s, org, main, kayole, admin = db
    kayole.is_active = False
    await s.commit()
    # fill the freed seats with new people at Main
    for n in ("C", "D"):
        s.add(User(org_id=org.id, name=n, pin_hash="x", role=UserRole.CASHIER, branch_id=main.id, is_active=True))
    await s.commit()  # 3 seats used (admin, C, D)
    with pytest.raises(HTTPException) as e:
        await branches_api.update_branch(kayole.id, BranchUpdate(is_active=True), s, admin)
    assert e.value.status_code == 402 and e.value.detail["resource"] == "users"


@pytest.mark.asyncio
async def test_reopen_rechecks_branch_limit(db):
    s, org, main, kayole, admin = db
    kayole.is_active = False
    s.add(Branch(org_id=org.id, name="Third", is_active=True, status="active"))
    await s.commit()
    with pytest.raises(HTTPException) as e:
        await branches_api.update_branch(kayole.id, BranchUpdate(is_active=True), s, admin)
    assert e.value.status_code == 402 and e.value.detail["resource"] == "branches"


@pytest.mark.asyncio
async def test_admin_is_never_blocked_by_a_closed_branch(db):
    s, org, main, kayole, admin = db
    admin.branch_id = main.id  # legacy data: owner was pinned to Main
    main.is_active = False
    await s.commit()
    u = await _reload(s, admin.id)
    assert u.branch_closed is False
    assert await seat_count(s, org.id) == 3  # admin + the two cashiers at open Kayole
