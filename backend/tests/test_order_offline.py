"""
Tests for sales recorded on a device (the mobile app, including while offline).

A sale rung up at the till has already left the shop by the time it reaches the
server, so the server must record it even when stock looks short, flag it for a
manager, keep the receipt number printed at the till, and be safe to retry.
These need real persistence, so they use an in-memory SQLite database like
test_mpesa_webhooks.py; the Postgres-only advisory lock is skipped there.
"""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401  (registers every table on Base.metadata)
from app.api.v1.orders import create_order as create_order_endpoint
from app.core.database import Base
from app.models.audit_log import AuditLog
from app.models.inventory import Inventory, InventoryBatch
from app.models.order import Order
from app.models.organization import Organization
from app.models.product import Product
from app.models.user import User, UserRole
from app.repositories.order import OrderRepository
from app.schemas.order import OrderCreate, OrderItemCreate
from app.services.order import OrderService, effective_sale_time


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine(
        "sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    # eTIMS tables use Postgres JSONB, which SQLite cannot create; order creation
    # treats eTIMS as best-effort, so they are left out here.
    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        yield s
    await engine.dispose()


@pytest_asyncio.fixture
async def shop(session):
    """An organisation, a cashier, and a product with 3 units in stock."""
    org = Organization(name="Acme Shop", slug="acme")
    session.add(org)
    await session.flush()
    cashier = User(org_id=org.id, name="Wanjiku", pin_hash="x")
    product = Product(org_id=org.id, name="Sugar 1kg", price=200)
    session.add_all([cashier, product])
    await session.flush()
    inv = Inventory(product_id=product.id, branch_id=None, quantity=3)
    session.add(inv)
    await session.flush()
    return SimpleNamespace(org=org, cashier=cashier, product=product, inv=inv)


def _order(shop, qty=1, **extra) -> OrderCreate:
    price = 200
    return OrderCreate(
        payment_method="cash",
        amount_paid=price * qty,
        items=[
            OrderItemCreate(
                product_id=shop.product.id,
                product_name=shop.product.name,
                quantity=qty,
                unit_price=price,
            )
        ],
        **extra,
    )


async def _create(session, shop, data):
    return await OrderService(session).create_order(
        org_id=shop.org.id,
        cashier_id=shop.cashier.id,
        cashier_name=shop.cashier.name,
        branch_id=None,
        org_slug=shop.org.slug,
        data=data,
    )


# ── Stock: a sale at the till is a fact ──────────────────────────────────────

async def test_server_side_sale_still_rejects_when_stock_is_short(session, shop):
    with pytest.raises(HTTPException) as exc:
        await _create(session, shop, _order(shop, qty=5))
    assert exc.value.status_code == 400
    assert "Insufficient stock" in exc.value.detail


async def test_till_sale_is_recorded_when_stock_is_short(session, shop):
    order = await _create(session, shop, _order(shop, qty=5, recorded_at_till=True, offline=True))

    assert order.stock_mismatch is True
    assert order.is_offline is True
    await session.refresh(shop.inv)
    assert shop.inv.quantity == -2  # goes negative so the manager can see the gap

    audit = await session.scalar(select(AuditLog).where(AuditLog.action == "order.stock_mismatch"))
    assert audit is not None
    assert audit.details["shortfalls"][0]["sold"] == 5
    assert audit.details["shortfalls"][0]["available"] == 3


async def test_till_sale_with_enough_stock_is_not_flagged(session, shop):
    order = await _create(session, shop, _order(shop, qty=2, recorded_at_till=True))
    assert order.stock_mismatch is False
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 1
    assert await session.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "order.stock_mismatch")) == 0


async def test_two_tills_selling_the_last_units_both_succeed(session, shop):
    first = await _create(session, shop, _order(shop, qty=2, recorded_at_till=True, receipt_ref="A1B2-000001"))
    second = await _create(session, shop, _order(shop, qty=2, recorded_at_till=True, receipt_ref="C3D4-000001"))

    assert first.stock_mismatch is False
    assert second.stock_mismatch is True
    assert await session.scalar(select(func.count(Order.id))) == 2


async def test_till_sale_into_batch_stock_takes_what_exists_and_flags_the_rest(session, shop):
    batch = InventoryBatch(
        product_id=shop.product.id,
        branch_id=None,
        quantity_received=2,
        quantity_remaining=2,
        cost_per_unit=150,
        received_date=date.today(),
    )
    session.add(batch)
    await session.flush()

    order = await _create(session, shop, _order(shop, qty=5, recorded_at_till=True))

    await session.refresh(batch)
    assert batch.quantity_remaining == 0
    assert order.stock_mismatch is True


# ── Till identity and timestamps ─────────────────────────────────────────────

async def test_receipt_ref_and_device_are_stored_and_searchable(session, shop):
    order = await _create(
        session, shop, _order(shop, recorded_at_till=True, receipt_ref="A1B2-000042", device_id="dev-1")
    )
    assert order.receipt_ref == "A1B2-000042"
    assert order.device_id == "dev-1"

    found = await OrderRepository(session).get_by_org(shop.org.id, None, search="000042")
    assert [o.id for o in found] == [order.id]

    flagged = await OrderRepository(session).get_by_org(shop.org.id, None, stock_mismatch=True)
    assert flagged == []


def test_effective_sale_time_uses_the_till_clock_within_limits():
    now = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)

    def data(**kw):
        return OrderCreate(payment_method="cash", amount_paid=0, items=[], **kw)

    two_hours_ago = now - timedelta(hours=2)
    assert effective_sale_time(data(recorded_at_till=True, client_created_at=two_hours_ago), now) == two_hours_ago
    # Not a till sale: server clock wins.
    assert effective_sale_time(data(client_created_at=two_hours_ago), now) is None
    # Future (wrong clock) and ancient timestamps are ignored.
    assert effective_sale_time(data(recorded_at_till=True, client_created_at=now + timedelta(hours=1)), now) is None
    assert effective_sale_time(data(recorded_at_till=True, client_created_at=now - timedelta(days=31)), now) is None
    # A few minutes of clock skew is clamped to now rather than rejected.
    assert effective_sale_time(data(recorded_at_till=True, client_created_at=now + timedelta(minutes=2)), now) == now
    # A timestamp with no timezone is read as UTC.
    naive = datetime(2026, 12, 8, 10, 0)
    assert effective_sale_time(data(recorded_at_till=True, client_created_at=naive), now) == naive.replace(tzinfo=timezone.utc)


async def test_offline_sale_is_dated_when_it_happened(session, shop):
    sold_at = datetime.now(timezone.utc) - timedelta(days=2)
    order = await _create(session, shop, _order(shop, recorded_at_till=True, client_created_at=sold_at))
    assert order.created_at.replace(tzinfo=timezone.utc).date() == sold_at.date()
    assert sold_at.strftime("%Y%m%d") in order.order_number


# ── Order numbers ────────────────────────────────────────────────────────────

async def test_order_numbers_are_unique_and_sequential(session, shop):
    numbers = []
    for _ in range(4):
        numbers.append((await _create(session, shop, _order(shop, qty=0 + 1, recorded_at_till=True))).order_number)
    assert len(set(numbers)) == 4
    assert [n.rsplit("-", 1)[1] for n in numbers] == ["00001", "00002", "00003", "00004"]


async def test_order_number_skips_one_that_is_already_taken(session, shop):
    first = await _create(session, shop, _order(shop, recorded_at_till=True))
    # Simulate a gap: delete the count-visible row's neighbour by renaming it so
    # count+1 points at a number that exists.
    first.order_number = first.order_number.rsplit("-", 1)[0] + "-00002"
    await session.flush()

    second = await _create(session, shop, _order(shop, recorded_at_till=True))
    assert second.order_number.endswith("-00003")


# ── Idempotent retries ───────────────────────────────────────────────────────

async def test_retry_with_same_key_returns_the_same_order_and_deducts_stock_once(session, shop):
    user = SimpleNamespace(
        id=shop.cashier.id, name=shop.cashier.name, org_id=shop.org.id, branch_id=None,
        role=UserRole.CASHIER,
    )
    data = _order(shop, qty=1, recorded_at_till=True, idempotency_key="key-123")

    first = await create_order_endpoint(data=data, session=session, current_user=user)
    second = await create_order_endpoint(data=data, session=session, current_user=user)

    assert first.id == second.id
    assert first.order_number == second.order_number
    assert await session.scalar(select(func.count(Order.id))) == 1
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 2  # deducted once, not twice


async def test_idempotency_key_is_not_matched_across_organisations(session, shop):
    other = Organization(name="Other Shop", slug="other")
    session.add(other)
    await session.flush()
    other_user = User(org_id=other.id, name="Otieno", pin_hash="x")
    session.add(other_user)
    await session.flush()

    user = SimpleNamespace(id=shop.cashier.id, name="Wanjiku", org_id=shop.org.id, branch_id=None, role=UserRole.CASHIER)
    mine = await create_order_endpoint(
        data=_order(shop, recorded_at_till=True, idempotency_key="shared-key"), session=session, current_user=user
    )

    intruder = SimpleNamespace(id=other_user.id, name="Otieno", org_id=other.id, branch_id=None, role=UserRole.CASHIER)
    with pytest.raises(HTTPException) as exc:
        await create_order_endpoint(
            data=OrderCreate(payment_method="cash", amount_paid=0, items=[], idempotency_key="shared-key"),
            session=session,
            current_user=intruder,
        )
    # The other shop never receives our order back.
    assert exc.value.status_code == 409
    assert mine.org_id == shop.org.id


# ── Decimal quantities (kg / litres) ─────────────────────────────────────────

async def test_fractional_quantity_sells_and_deducts_exactly(session, shop):
    shop.inv.quantity = 10
    await session.flush()
    data = _order(shop, qty=2.5)
    order = await _create(session, shop, data)
    from app.models.order import OrderItem

    item = await session.scalar(select(OrderItem).where(OrderItem.order_id == order.id))
    assert item.quantity == 2.5
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 7.5


async def test_repeated_fractions_do_not_drift(session, shop):
    shop.inv.quantity = 1
    await session.flush()
    for _ in range(10):
        await _create(session, shop, _order(shop, qty=0.1, recorded_at_till=True))
    await session.refresh(shop.inv)
    assert shop.inv.quantity == pytest.approx(0.0, abs=1e-9)


def test_whole_quantities_serialise_as_integers_for_old_clients():
    from app.schemas.order import OrderItemCreate

    whole = OrderItemCreate(product_id=1, product_name="x", quantity=3, unit_price=10)
    frac = OrderItemCreate(product_id=1, product_name="x", quantity=0.25, unit_price=10)
    assert whole.model_dump(mode="json")["quantity"] == 3
    assert isinstance(whole.model_dump(mode="json")["quantity"], int)
    assert frac.model_dump(mode="json")["quantity"] == 0.25
