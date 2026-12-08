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
