"""Push: phones register per person; the right people get the buzz."""
import pytest
from sqlalchemy import select

from app.api.v1.devices import TokenIn, register_device, unregister_device
from app.models.device_token import DeviceToken
from app.models.user import UserRole
from app.services import push

from tests.test_order_offline import session, shop  # noqa: F401


async def test_register_moves_a_phone_to_whoever_signs_in_and_unregister_removes_it(session, shop):
    tok = "t" * 40
    await register_device(TokenIn(token=tok), session, shop.cashier)
    await register_device(TokenIn(token=tok), session, shop.cashier)  # again: no duplicate
    rows = (await session.execute(select(DeviceToken))).scalars().all()
    assert len(rows) == 1 and rows[0].user_id == shop.cashier.id
    await unregister_device(TokenIn(token=tok), session, shop.cashier)
    assert (await session.execute(select(DeviceToken))).scalars().all() == []


async def test_tokens_for_respects_roles(session, shop):
    await register_device(TokenIn(token="c" * 40), session, shop.cashier)
    got = await push.tokens_for(session, shop.org.id, roles=(UserRole.ADMIN, UserRole.MANAGER))
    assert got == []  # a cashier's phone is not told about stock
    got = await push.tokens_for(session, shop.org.id, roles=(UserRole.CASHIER,))
    assert got == ["c" * 40]


def test_notify_is_a_no_op_without_firebase_setup():
    push.notify(["x" * 40], "t", "b")  # no FCM key configured: must not raise or schedule anything


async def test_test_button_says_why_nothing_was_sent(session, shop, monkeypatch):
    from app.api.v1.devices import test_push
    out = await test_push(0, session, shop.cashier)
    assert out["ok"] is False and out["devices"] == 0  # no phone registered yet

    await register_device(TokenIn(token="d" * 40), session, shop.cashier)
    monkeypatch.setattr(push.settings, "FCM_SERVICE_ACCOUNT_B64", "")
    out = await test_push(0, session, shop.cashier)
    assert out["ok"] is False and out["devices"] == 1 and "not set up" in out["detail"]
