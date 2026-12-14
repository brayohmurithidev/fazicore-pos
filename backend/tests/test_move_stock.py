"""Stock that sits on a parent product can be moved into its variants."""
import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.api.v1.products import move_parent_stock_to_variants
from app.models.inventory import Inventory
from app.models.product import Product
from app.models.user import UserRole
from app.schemas.product import MoveStockItem, MoveStockToVariantsIn

from tests.test_order_offline import session, shop  # noqa: F401


async def _variant(session, shop, name):
    v = Product(org_id=shop.org.id, name=name, price=70, parent_product_id=shop.product.id)
    session.add(v)
    await session.flush()
    return v


async def _stock(session, pid):
    return await session.scalar(select(Inventory.quantity).where(Inventory.product_id == pid)) or 0


async def test_moves_stock_across(session, shop):
    shop.cashier.role = UserRole.ADMIN
    a, b = await _variant(session, shop, "A"), await _variant(session, shop, "B")
    out = await move_parent_stock_to_variants(
        shop.product.id,
        MoveStockToVariantsIn(allocations=[MoveStockItem(variant_id=a.id, quantity=2), MoveStockItem(variant_id=b.id, quantity=1)]),
        session, shop.cashier)
    assert out["moved"] == 3 and out["left_on_product"] == 0
    assert await _stock(session, shop.product.id) == 0
    assert await _stock(session, a.id) == 2 and await _stock(session, b.id) == 1


async def test_cannot_move_more_than_held(session, shop):
    shop.cashier.role = UserRole.ADMIN
    a = await _variant(session, shop, "A")
    with pytest.raises(HTTPException) as e:
        await move_parent_stock_to_variants(
            shop.product.id, MoveStockToVariantsIn(allocations=[MoveStockItem(variant_id=a.id, quantity=9)]),
            session, shop.cashier)
    assert e.value.status_code == 400
    assert await _stock(session, shop.product.id) == 3


async def test_cashier_refused(session, shop):
    a = await _variant(session, shop, "A")
    with pytest.raises(HTTPException) as e:
        await move_parent_stock_to_variants(
            shop.product.id, MoveStockToVariantsIn(allocations=[MoveStockItem(variant_id=a.id, quantity=1)]),
            session, shop.cashier)
    assert e.value.status_code == 403
