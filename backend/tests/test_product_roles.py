"""Cashiers cannot add, edit or delete products."""
import pytest
from fastapi import HTTPException

from app.api.v1.products import create_product, delete_product, update_product
from app.schemas.product import ProductCreate, ProductUpdate

from tests.test_order_offline import session, shop  # noqa: F401


async def test_cashier_cannot_edit_create_or_delete(session, shop):
    for call in (
        update_product(shop.product.id, ProductUpdate(name="Hacked"), session, shop.cashier),
        create_product(ProductCreate(name="Free money", price=1), session, shop.cashier),
        delete_product(shop.product.id, session, shop.cashier),
    ):
        with pytest.raises(HTTPException) as e:
            await call
        assert e.value.status_code == 403
