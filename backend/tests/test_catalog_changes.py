"""Incremental catalog sync: the change log and GET /sync/catalog-changes.

Devices keep a cursor and ask for what changed since. The two things a plain
`updated_at` filter could never report are covered here: stock moves (a
separate table) and hard deletes.
"""
from types import SimpleNamespace

import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.api.v1.catalog_sync import catalog_changes, customer_changes
from app.core.database import Base
from app.models.catalog_change import CatalogChange, mark_full_resync
from app.models.customer import Customer
from app.models.inventory import Inventory
from app.models.organization import Organization
from app.models.product import Product
from app.models.user import UserRole


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine(
        "sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


@pytest_asyncio.fixture
async def org(session):
    o = Organization(name="Acme", slug="acme")
    other = Organization(name="Other", slug="other")
    session.add_all([o, other])
    await session.flush()
    return SimpleNamespace(id=o.id, other_id=other.id)


def _user(org_id):
    return SimpleNamespace(org_id=org_id, role=UserRole.ADMIN, branch_id=None)


async def _changes(session, org_id, since):
    return await catalog_changes(since=since, branch_id=None, limit=500, session=session, current_user=_user(org_id))


async def _log(session, org_id):
    rows = (await session.execute(select(CatalogChange).where(CatalogChange.org_id == org_id).order_by(CatalogChange.id))).scalars()
    return [(r.product_id, r.op) for r in rows]


async def test_first_sync_asks_for_a_full_pull_and_hands_back_a_cursor(session, org):
    session.add(Product(org_id=org.id, name="Sugar", price=100))
    await session.flush()
    res = await _changes(session, org.id, None)
    assert res.full_resync is True
    assert res.cursor > 0


async def test_new_product_is_reported_after_the_cursor(session, org):
    first = await _changes(session, org.id, None)
    p = Product(org_id=org.id, name="Sugar", price=100)
    session.add(p)
    await session.flush()

    res = await _changes(session, org.id, first.cursor)
    assert res.full_resync is False
    assert [x.name for x in res.products] == ["Sugar"]
    assert res.cursor > first.cursor
    assert (await _changes(session, org.id, res.cursor)).products == []


async def test_a_stock_change_alone_is_reported(session, org):
    p = Product(org_id=org.id, name="Sugar", price=100)
    session.add(p)
    await session.flush()
    inv = Inventory(product_id=p.id, branch_id=None, quantity=10)
    session.add(inv)
    await session.flush()
    cursor = (await _changes(session, org.id, None)).cursor

    inv.quantity = 7  # a sale elsewhere; the products row itself is untouched
    await session.flush()

    res = await _changes(session, org.id, cursor)
    assert [(x.name, x.stock_quantity) for x in res.products] == [("Sugar", 7)]


async def test_a_hard_delete_is_reported_as_deleted(session, org):
    p = Product(org_id=org.id, name="Sugar", price=100)
    session.add(p)
    await session.flush()
    pid = p.id
    cursor = (await _changes(session, org.id, None)).cursor

    await session.delete(p)
    await session.flush()

    res = await _changes(session, org.id, cursor)
    assert res.deleted_product_ids == [pid]
    assert res.products == []


async def test_a_deactivated_product_is_reported_as_deleted(session, org):
    p = Product(org_id=org.id, name="Sugar", price=100)
    session.add(p)
    await session.flush()
    cursor = (await _changes(session, org.id, None)).cursor
    p.is_active = False
    await session.flush()

    res = await _changes(session, org.id, cursor)
    assert res.deleted_product_ids == [p.id]


async def test_many_edits_to_one_product_collapse_to_one_entry(session, org):
    p = Product(org_id=org.id, name="Sugar", price=100)
    session.add(p)
    await session.flush()
    cursor = (await _changes(session, org.id, None)).cursor
    for price in (110, 120, 130):
        p.price = price
        await session.flush()

    res = await _changes(session, org.id, cursor)
    assert len(res.products) == 1
    assert res.products[0].price == 130


async def test_changes_in_another_org_never_leak(session, org):
    cursor = (await _changes(session, org.id, None)).cursor
    session.add(Product(org_id=org.other_id, name="Not yours", price=1))
    await session.flush()

    res = await _changes(session, org.id, cursor)
    assert res.products == []
    assert await _log(session, org.id) == []


async def test_a_broad_change_forces_a_full_pull(session, org):
    cursor = (await _changes(session, org.id, None)).cursor
    await mark_full_resync(session, org.id)
    res = await _changes(session, org.id, cursor)
    assert res.full_resync is True


async def test_a_cursor_from_the_future_forces_a_full_pull(session, org):
    session.add(Product(org_id=org.id, name="Sugar", price=100))
    await session.flush()
    res = await _changes(session, org.id, 10_000)
    assert res.full_resync is True


async def test_too_many_changes_forces_a_full_pull(session, org):
    cursor = (await _changes(session, org.id, None)).cursor
    session.add_all([Product(org_id=org.id, name=f"P{i}", price=1) for i in range(5)])
    await session.flush()
    res = await catalog_changes(since=cursor, branch_id=None, limit=3, session=session, current_user=_user(org.id))
    assert res.full_resync is True


# ── customers ────────────────────────────────────────────────────────────────


async def _cust(session, org_id, since):
    return await customer_changes(since=since, limit=500, session=session, current_user=_user(org_id))


async def test_customer_changes_report_new_edited_and_deleted(session, org):
    first = await _cust(session, org.id, None)
    assert first.full_resync is True

    c = Customer(org_id=org.id, name="Wanjiru", phone="0700000001")
    gone = Customer(org_id=org.id, name="Gone")
    session.add_all([c, gone])
    await session.flush()
    res = await _cust(session, org.id, first.cursor)
    assert res.full_resync is False
    assert sorted(x.name for x in res.customers) == ["Gone", "Wanjiru"]

    cursor = res.cursor
    c.loyalty_points = 40
    gid = gone.id
    await session.delete(gone)
    await session.flush()
    res = await _cust(session, org.id, cursor)
    assert [(x.name, x.loyalty_points) for x in res.customers] == [("Wanjiru", 40)]
    assert res.deleted_customer_ids == [gid]
    assert (await _cust(session, org.id, res.cursor)).customers == []


async def test_customer_and_product_logs_do_not_disturb_each_other(session, org):
    p_cursor = (await _changes(session, org.id, None)).cursor
    c_cursor = (await _cust(session, org.id, None)).cursor
    session.add(Product(org_id=org.id, name="Sugar", price=100))
    session.add(Customer(org_id=org.id, name="Wanjiru"))
    await session.flush()

    pr = await _changes(session, org.id, p_cursor)
    cr = await _cust(session, org.id, c_cursor)
    assert pr.full_resync is False and [x.name for x in pr.products] == ["Sugar"]
    assert cr.full_resync is False and [x.name for x in cr.customers] == ["Wanjiru"]


async def test_customer_changes_in_another_org_never_leak(session, org):
    cursor = (await _cust(session, org.id, None)).cursor
    session.add(Customer(org_id=org.other_id, name="Not yours"))
    await session.flush()
    res = await _cust(session, org.id, cursor)
    assert res.customers == [] and res.deleted_customer_ids == []
