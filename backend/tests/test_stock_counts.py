"""Stock take: count, review, then correct stock without losing sales made meanwhile."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.api.v1.stock_counts import (
    CountCreate, LinesUpdate, LineUpdate, complete_count, save_counts, start_count,
)
from app.models.user import UserRole

from tests.test_order_offline import _create, _order, session, shop  # noqa: F401


def _admin(shop):
    return SimpleNamespace(id=shop.cashier.id, name="Boss", role=UserRole.ADMIN, org_id=shop.org.id, branch_id=None)


async def _start(session, shop):
    return await start_count(CountCreate(), session=session, current_user=_admin(shop))


async def test_count_corrects_stock_to_what_was_counted(session, shop):
    c = await _start(session, shop)
    assert c.lines_total == 1 and c.lines[0].expected_qty == 3
    await save_counts(c.id, LinesUpdate(lines=[LineUpdate(line_id=c.lines[0].id, counted_qty=5)]),
                      session=session, current_user=_admin(shop))
    done = await complete_count(c.id, session=session, current_user=_admin(shop))

    assert done.status == "completed"
    assert done.lines[0].applied_change == 2
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 5


async def test_sales_made_while_counting_are_kept(session, shop):
    c = await _start(session, shop)  # system says 3
    await _create(session, shop, _order(shop, qty=1))  # one sold while counting -> 2 now
    await save_counts(c.id, LinesUpdate(lines=[LineUpdate(line_id=c.lines[0].id, counted_qty=2)]),
                      session=session, current_user=_admin(shop))
    await complete_count(c.id, session=session, current_user=_admin(shop))

    await session.refresh(shop.inv)
    # counted 2 vs 3 expected = 1 missing; on top of the 1 sold, 1 is left
    assert shop.inv.quantity == 1


async def test_uncounted_products_are_left_alone(session, shop):
    c = await _start(session, shop)
    await complete_count(c.id, session=session, current_user=_admin(shop))
    await session.refresh(shop.inv)
    assert shop.inv.quantity == 3


async def test_cashiers_cannot_start_a_stock_take(session, shop):
    cashier = SimpleNamespace(id=1, name="C", role=UserRole.CASHIER, org_id=shop.org.id, branch_id=None)
    with pytest.raises(HTTPException) as exc:
        await start_count(CountCreate(), session=session, current_user=cashier)
    assert exc.value.status_code == 403


async def test_only_one_open_count_per_branch(session, shop):
    await _start(session, shop)
    with pytest.raises(HTTPException) as exc:
        await _start(session, shop)
    assert "already in progress" in exc.value.detail
