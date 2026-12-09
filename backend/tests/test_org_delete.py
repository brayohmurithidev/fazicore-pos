"""Deleting an organization removes everything it owns, and nothing else."""
import pytest
import pytest_asyncio
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.core.database import Base
from app.models.branch import Branch
from app.models.category import Category
from app.models.inventory import Inventory
from app.models.order import Order, OrderItem, PaymentMethod
from app.models.organization import Organization
from app.models.platform_admin import PlatformAdmin
from app.models.platform_audit_log import PlatformAuditLog
from app.models.product import Product
from app.models.user import User, UserRole
from app.services.org_delete import purge_organization


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine(
        "sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )

    @event.listens_for(engine.sync_engine, "connect")
    def _fk_on(dbapi_conn, _):  # make SQLite enforce foreign keys like Postgres does
        dbapi_conn.execute("PRAGMA foreign_keys=ON")

    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        yield s
    await engine.dispose()


# eTIMS tables use Postgres JSONB and are not created under SQLite.
SKIP = frozenset(t.name for t in Base.metadata.sorted_tables if t.name.startswith("etims"))


async def _org_with_data(session, slug):
    org = Organization(name=slug, slug=slug)
    session.add(org)
    await session.flush()
    branch = Branch(org_id=org.id, name="Main")
    session.add(branch)
    await session.flush()
    user = User(org_id=org.id, name="Owner", pin_hash="x", role=UserRole.ADMIN, branch_id=branch.id)
    cat = Category(org_id=org.id, name="Food")
    session.add_all([user, cat])
    await session.flush()
    prod = Product(org_id=org.id, name="Bread", price=50, category_id=cat.id)
    session.add(prod)
    await session.flush()
    session.add(Inventory(product_id=prod.id, branch_id=branch.id, quantity=5))
    order = Order(org_id=org.id, branch_id=branch.id, cashier_id=user.id, order_number=f"{slug}-1", payment_method=PaymentMethod.CASH,
                  subtotal=50, total=50)
    session.add(order)
    await session.flush()
    session.add(OrderItem(order_id=order.id, product_id=prod.id, product_name="Bread", quantity=1,
                          unit_price=50, total=50))
    await session.commit()
    return org


async def _count(session, model):
    return await session.scalar(select(func.count()).select_from(model))


async def test_purge_removes_the_org_and_all_its_data(session):
    a = await _org_with_data(session, "alpha")
    await purge_organization(session, a.id, SKIP)
    await session.commit()
    for model in (Organization, Branch, User, Category, Product, Inventory, Order, OrderItem):
        assert await _count(session, model) == 0, model.__name__


async def test_purge_leaves_other_organizations_alone(session):
    a = await _org_with_data(session, "alpha")
    await _org_with_data(session, "beta")
    await purge_organization(session, a.id, SKIP)
    await session.commit()
    assert await _count(session, Organization) == 1
    for model in (Branch, User, Category, Product, Inventory, Order, OrderItem):
        assert await _count(session, model) == 1, model.__name__


async def test_platform_audit_trail_is_kept(session):
    a = await _org_with_data(session, "alpha")
    admin = PlatformAdmin(email="b@x.com", name="Brian", password_hash="x")
    session.add(admin)
    await session.flush()
    session.add(PlatformAuditLog(admin_id=admin.id, admin_name="Brian", org_id=a.id, action="org.suspend"))
    await session.commit()
    await purge_organization(session, a.id, SKIP)
    await session.commit()
    row = await session.scalar(select(PlatformAuditLog))
    assert row.action == "org.suspend" and row.org_id is None
