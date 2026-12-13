from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.promotions import (
    PromotionIn, create_promotion, current_promotions, delete_promotion, list_promotions, update_promotion,
)
from app.models.user import UserRole

from tests.test_order_offline import session, shop  # noqa: F401


def _u(shop, role=UserRole.MANAGER, org_id=None):
    return SimpleNamespace(id=1, name="M", role=role, org_id=org_id or shop.org.id)


def _promo(**kw):
    base = dict(name="Sale", type="percent_off", value=10)
    base.update(kw)
    return PromotionIn(**base)


async def test_manager_creates_and_lists(session, shop):
    p = await create_promotion(_promo(), session=session, current_user=_u(shop))
    assert p.id and p.scope == "all"
    assert [x.id for x in await list_promotions(session=session, current_user=_u(shop))] == [p.id]


async def test_cashier_cannot_manage_but_can_read_current(session, shop):
    with pytest.raises(HTTPException) as exc:
        await create_promotion(_promo(), session=session, current_user=_u(shop, UserRole.CASHIER))
    assert exc.value.status_code == 403
    await create_promotion(_promo(), session=session, current_user=_u(shop))
    cur = await current_promotions(session=session, current_user=_u(shop, UserRole.CASHIER))
    assert len(cur) == 1


async def test_current_skips_off_ended_and_other_shops(session, shop):
    await create_promotion(_promo(name="live"), session=session, current_user=_u(shop))
    await create_promotion(_promo(name="off", is_active=False), session=session, current_user=_u(shop))
    await create_promotion(_promo(name="old", ends_on=date.today() - timedelta(days=5)), session=session, current_user=_u(shop))
    cur = await current_promotions(session=session, current_user=_u(shop))
    assert [p.name for p in cur] == ["live"]
    assert await current_promotions(session=session, current_user=_u(shop, org_id=999)) == []


async def test_update_and_delete_are_scoped_to_the_shop(session, shop):
    p = await create_promotion(_promo(), session=session, current_user=_u(shop))
    with pytest.raises(HTTPException) as exc:
        await update_promotion(p.id, _promo(name="x"), session=session, current_user=_u(shop, org_id=999))
    assert exc.value.status_code == 404
    await delete_promotion(p.id, session=session, current_user=_u(shop))
    assert await list_promotions(session=session, current_user=_u(shop)) == []


@pytest.mark.parametrize("kw", [
    dict(type="percent_off", value=0),
    dict(type="percent_off", value=150),
    dict(type="amount_off", value=0),
    dict(type="buy_x_get_y", buy_qty=2),
    dict(type="bundle_price", value=100, buy_qty=1),
    dict(type="spend_discount", value=5),
    dict(scope="category"),
    dict(scope="product"),
    dict(starts_on=date(2026, 12, 10), ends_on=date(2026, 12, 1)),
    dict(days=[7]),
    dict(name="  "),
])
def test_bad_offers_are_rejected(kw):
    with pytest.raises(ValidationError):
        _promo(**kw)


async def test_happy_hour_times_saved_and_must_come_as_a_pair(session, shop):
    p = await create_promotion(_promo(start_time="17:00", end_time="19:30"), session=session, current_user=_u(shop))
    assert (p.start_time, p.end_time) == ("17:00", "19:30")
    with pytest.raises(ValidationError):
        _promo(start_time="17:00")
    with pytest.raises(ValidationError):
        _promo(start_time="5pm", end_time="19:00")
