"""Only stock staff, managers and admins may change stock, and only for their own shop."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.v1.inventory import ManualAdjustRequest, adjust_inventory
from app.models.organization import Organization
from app.models.product import Product
from app.models.user import UserRole

from tests.test_order_offline import session, shop  # noqa: F401


def _user(shop, role, org_id=None):
    return SimpleNamespace(id=1, name="U", role=role, org_id=org_id or shop.org.id, branch_id=None)


async def test_cashier_cannot_adjust_stock(session, shop):
    req = ManualAdjustRequest(product_id=shop.product.id, qty_change=5)
    with pytest.raises(HTTPException) as exc:
        await adjust_inventory(req, session=session, current_user=_user(shop, UserRole.CASHIER))
    assert exc.value.status_code == 403
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 3


async def test_manager_can_adjust_own_shop(session, shop):
    req = ManualAdjustRequest(product_id=shop.product.id, qty_change=5)
    await adjust_inventory(req, session=session, current_user=_user(shop, UserRole.MANAGER))
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 8


async def test_cannot_adjust_another_shops_product(session, shop):
    other = Organization(name="Other", slug="other")
    session.add(other)
    await session.flush()
    req = ManualAdjustRequest(product_id=shop.product.id, qty_change=5)
    with pytest.raises(HTTPException) as exc:
        await adjust_inventory(req, session=session, current_user=_user(shop, UserRole.ADMIN, org_id=other.id))
    assert exc.value.status_code == 404
