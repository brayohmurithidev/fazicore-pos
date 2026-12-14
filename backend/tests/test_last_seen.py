"""Admin support view: when a business last signed in and synced."""
from app.api.v1.admin import _org_out
from app.services.activity import touch_login, touch_sync

from tests.test_order_offline import session, shop  # noqa: F401


async def test_login_and_sync_are_remembered_and_sync_is_throttled(session, shop):  # noqa: F811
    org = shop.org
    out = await _org_out(org, session)
    assert out.last_login_at is None and out.last_sync_at is None

    await touch_login(session, org.id, "Alex")
    await touch_sync(session, org.id)
    await session.refresh(org)
    first = org.last_sync_at
    assert org.last_login_name == "Alex" and org.last_login_at is not None and first is not None

    await touch_sync(session, org.id)  # inside the minute: no new write
    await session.refresh(org)
    assert org.last_sync_at == first
    out = await _org_out(org, session)
    assert out.last_login_name == "Alex" and out.last_sync_at == first
