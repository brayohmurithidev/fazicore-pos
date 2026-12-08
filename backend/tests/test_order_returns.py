"""Partial returns and refunds on a completed sale."""
import pytest
from fastapi import HTTPException

from app.models.order import OrderStatus, PaymentStatus
from app.schemas.order import OrderReturnCreate, ReturnLine
from app.repositories.order import OrderRepository
from app.services.order import OrderService

from tests.test_order_offline import _create, _order, session, shop  # noqa: F401


async def _sale(session, shop, qty):
    order = await _create(session, shop, _order(shop, qty=qty))
    return await OrderRepository(session).get_with_items(order.id)


def _ret(order, qty, **kw):
    return OrderReturnCreate(items=[ReturnLine(order_item_id=order.items[0].id, quantity=qty)], **kw)


async def test_partial_return_restocks_and_refunds(session, shop):
    order = await _sale(session, shop, 2)
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 1

    ret = await OrderService(session).return_items(order, shop.cashier.id, "Wanjiku", _ret(order, 1))

    assert ret.refund_amount == 200
    assert ret.refund_method == "cash"
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 2
    assert order.items[0].returned_quantity == 1
    assert order.status == OrderStatus.COMPLETED  # one still kept by the customer


async def test_returning_everything_marks_sale_refunded(session, shop):
    order = await _sale(session, shop, 2)
    await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 2))
    assert order.status == OrderStatus.REFUNDED
    assert order.payment_status == PaymentStatus.REFUNDED


async def test_cannot_return_more_than_was_bought(session, shop):
    order = await _sale(session, shop, 2)
    await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 1))
    with pytest.raises(HTTPException) as exc:
        await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 2))
    assert exc.value.status_code == 400
    assert "can still be returned" in exc.value.detail


async def test_damaged_goods_are_refunded_but_not_restocked(session, shop):
    order = await _sale(session, shop, 1)
    await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 1, restock=False))
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 2  # unchanged since the sale


async def test_shift_expected_cash_nets_off_change_and_cash_refunds(session, shop):
    from datetime import date, datetime, timedelta, timezone
    from types import SimpleNamespace

    from app.api.v1.reports import shift_report
    from app.models.attendance import Attendance
    from app.models.user import UserRole

    session.add(Attendance(
        user_id=shop.cashier.id, org_id=shop.org.id, date=date.today(),
        clock_in=datetime.now(timezone.utc) - timedelta(hours=1), opening_float=1000,
    ))
    data = _order(shop, qty=2, cash_amount=500)
    data.amount_paid = 500  # total 400, so 100 change
    order = await OrderRepository(session).get_with_items(
        (await _create(session, shop, data)).id
    )
    await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 1))  # 200 cash back
    await session.commit()

    admin = SimpleNamespace(role=UserRole.ADMIN, org_id=shop.org.id)
    [shift] = await shift_report(report_date=None, user_id=None, branch_id=None, session=session, current_user=admin)

    assert shift.cash_sales == 400
    assert shift.cash_refunds == 200
    assert shift.expected_cash == 1200


async def test_refund_shares_order_level_discount(session, shop):
    data = _order(shop, qty=2)  # 400
    data.discount_amount = 40  # cart-level 10% off -> customer paid 360
    data.amount_paid = 360
    order = await OrderRepository(session).get_with_items((await _create(session, shop, data)).id)
    ret = await OrderService(session).return_items(order, shop.cashier.id, "W", _ret(order, 1))
    assert ret.refund_amount == 180  # half of what was actually paid, not 200
