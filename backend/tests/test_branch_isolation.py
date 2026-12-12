"""Branch rules: who may move stock, and which products a branch carries."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.v1.expenditures import ExpenditureCreate, create_expenditure, list_expenditures
from app.api.v1.products import list_products
from app.api.v1.stock_transfers import (
    TransferInitiate, confirm_transfer, initiate_transfer, list_transfers,
)
from app.core.branch_scope import scoped_branch, sees_all_branches
from app.models.branch import Branch
from app.models.inventory import Inventory
from app.models.product import Product
from app.models.user import UserRole

from tests.test_order_offline import session, shop  # noqa: F401


def _user(shop, role, branch_id):
    return SimpleNamespace(id=shop.cashier.id, name="U", role=role, org_id=shop.org.id, branch_id=branch_id)


@pytest.fixture
async def two_branches(session, shop):
    a = Branch(org_id=shop.org.id, name="Town")
    b = Branch(org_id=shop.org.id, name="Westlands")
    session.add_all([a, b])
    await session.flush()
    shop.inv.branch_id = a.id
    shop.inv.quantity = 10
    await session.flush()
    shop.a, shop.b = a, b
    return shop


def test_who_sees_every_branch():
    ns = SimpleNamespace
    assert sees_all_branches(ns(role=UserRole.ADMIN, branch_id=3))
    assert sees_all_branches(ns(role=UserRole.MANAGER, branch_id=None))  # head manager
    assert not sees_all_branches(ns(role=UserRole.MANAGER, branch_id=3))
    assert not sees_all_branches(ns(role=UserRole.CASHIER, branch_id=None))
    # a branch user cannot ask for another branch
    assert scoped_branch(ns(role=UserRole.CASHIER, branch_id=3), 9) == 3
    assert scoped_branch(ns(role=UserRole.ADMIN, branch_id=3), 9) == 9


async def test_cashier_cannot_transfer_stock(session, two_branches):
    s = two_branches
    with pytest.raises(HTTPException) as exc:
        await initiate_transfer(
            TransferInitiate(product_id=s.product.id, from_branch_id=s.a.id, to_branch_id=s.b.id, quantity=1),
            session=session, current_user=_user(s, UserRole.CASHIER, s.a.id),
        )
    assert exc.value.status_code == 403


async def test_branch_manager_can_only_send_from_own_branch(session, two_branches):
    s = two_branches
    with pytest.raises(HTTPException) as exc:
        await initiate_transfer(
            TransferInitiate(product_id=s.product.id, from_branch_id=s.a.id, to_branch_id=s.b.id, quantity=1),
            session=session, current_user=_user(s, UserRole.MANAGER, s.b.id),
        )
    assert exc.value.status_code == 403


async def test_transfer_rejects_a_branch_from_another_business(session, two_branches):
    s = two_branches
    with pytest.raises(HTTPException) as exc:
        await initiate_transfer(
            TransferInitiate(product_id=s.product.id, from_branch_id=s.a.id, to_branch_id=99999, quantity=1),
            session=session, current_user=_user(s, UserRole.ADMIN, None),
        )
    assert exc.value.status_code == 404


async def test_only_the_receiving_branch_confirms_and_lists_are_scoped(session, two_branches):
    s = two_branches
    sender = _user(s, UserRole.MANAGER, s.a.id)
    t = await initiate_transfer(
        TransferInitiate(product_id=s.product.id, from_branch_id=s.a.id, to_branch_id=s.b.id, quantity=4),
        session=session, current_user=sender,
    )
    with pytest.raises(HTTPException) as exc:
        await confirm_transfer(t.id, session=session, current_user=sender)  # the sender cannot receive
    assert exc.value.status_code == 403

    receiver = _user(s, UserRole.STOCK, s.b.id)
    done = await confirm_transfer(t.id, session=session, current_user=receiver)
    assert done.status == "confirmed"

    # a third branch sees nothing
    c = Branch(org_id=s.org.id, name="Karen")
    session.add(c)
    await session.flush()
    assert await list_transfers(None, 100, session=session, current_user=_user(s, UserRole.MANAGER, c.id)) == []
    assert len(await list_transfers(None, 100, session=session, current_user=receiver)) == 1


async def test_a_branch_only_lists_products_it_holds(session, two_branches):
    s = two_branches
    other = Product(org_id=s.org.id, name="Only at Town", price=50)
    session.add(other)
    await session.flush()
    session.add(Inventory(product_id=other.id, branch_id=s.a.id, quantity=5))
    await session.flush()

    westlands = _user(s, UserRole.CASHIER, s.b.id)
    names = [p.name for p in await list_products(
        q=None, category_id=None, branch_id=None, parents_only=False, include_unstocked=False,
        skip=0, limit=50, session=session, current_user=westlands)]
    assert names == []  # Westlands holds nothing yet

    # after a transfer lands there, it shows up
    sender = _user(s, UserRole.MANAGER, s.a.id)
    t = await initiate_transfer(
        TransferInitiate(product_id=s.product.id, from_branch_id=s.a.id, to_branch_id=s.b.id, quantity=2),
        session=session, current_user=sender)
    await confirm_transfer(t.id, session=session, current_user=_user(s, UserRole.MANAGER, s.b.id))
    names = [p.name for p in await list_products(
        q=None, category_id=None, branch_id=None, parents_only=False, include_unstocked=False,
        skip=0, limit=50, session=session, current_user=westlands)]
    assert names == [s.product.name]

    # head office still sees the whole catalogue
    admin = _user(s, UserRole.ADMIN, None)
    assert len(await list_products(
        q=None, category_id=None, branch_id=None, parents_only=False, include_unstocked=False,
        skip=0, limit=50, session=session, current_user=admin)) == 2


async def test_expenses_stay_inside_the_branch(session, two_branches):
    s = two_branches
    town = _user(s, UserRole.MANAGER, s.a.id)
    west = _user(s, UserRole.MANAGER, s.b.id)
    await create_expenditure(ExpenditureCreate(category="rent", amount=1000, date="2026-12-01", branch_id=s.b.id),
                             session=session, current_user=town)  # tries to book into Westlands
    assert len(await list_expenditures(None, None, None, None, session=session, current_user=town)) == 1
    assert await list_expenditures(None, None, None, None, session=session, current_user=west) == []
