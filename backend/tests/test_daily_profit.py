"""Profit and till cash on the daily summary."""
from datetime import datetime, timezone
from types import SimpleNamespace

from app.api.v1.reports import daily_summary
from app.models.user import UserRole
from app.repositories.order import OrderRepository
from app.services.order import OrderService
from app.schemas.order import OrderReturnCreate, ReturnLine

from tests.test_order_offline import _create, _order, session, shop  # noqa: F401


async def test_profit_uses_cost_at_time_of_sale_and_nets_returns(session, shop):
    shop.product.cost = 150  # sells at 200
    await session.flush()
    order = await _create(session, shop, _order(shop, qty=2, cash_amount=400))
    order = await OrderRepository(session).get_with_items(order.id)
    assert float(order.items[0].unit_cost) == 150
    shop.product.cost = 190  # a later cost change must not rewrite the sale
    await OrderService(session).return_items(
        order, shop.cashier.id, "W",
        OrderReturnCreate(items=[ReturnLine(order_item_id=order.items[0].id, quantity=1)]),
    )
    await session.commit()

    admin = SimpleNamespace(role=UserRole.ADMIN, org_id=shop.org.id, branch_id=None)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    r = await daily_summary(report_date=today, branch_id=None, tz_offset=0, session=session, current_user=admin)
    assert r.profit_sales == 1
    assert r.gross_profit == 50      # one kept: 200 - 150
    assert r.cash_refunds == 200
    assert r.cash_in_till == 200     # 400 cash taken - 200 refunded


async def test_sale_without_cost_gives_no_profit(session, shop):
    await _create(session, shop, _order(shop, qty=1, cash_amount=200))
    await session.commit()
    admin = SimpleNamespace(role=UserRole.ADMIN, org_id=shop.org.id, branch_id=None)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    r = await daily_summary(report_date=today, branch_id=None, tz_offset=0, session=session, current_user=admin)
    assert r.gross_profit is None and r.profit_sales == 0
