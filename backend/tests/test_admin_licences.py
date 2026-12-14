"""Admin keeps a record of offline licences; the server never signs, it only reads what was pasted."""
from datetime import date

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models.platform_audit_log import PlatformAuditLog

from app.api.v1.admin_licences import LicenceIn, LicenceUpdate, add_licence, list_licences, update_licence
from app.licensing import generate_keypair, issue, peek

from tests.test_order_offline import session  # noqa: F401


class _Admin:
    id = None
    name = "Test admin"


def _licence(fp: str, business: str = "Mama Njeri Shop") -> str:
    priv, _pub = generate_keypair()
    return issue(priv, business=business, fingerprint=fp, platform="windows",
                 updates_until=date(2027, 12, 14), licence_id="lic-1", issued_at=date(2026, 12, 14))


@pytest.mark.parametrize("fp", ["0123456789abcdef0123", "my-long-fingerprint"])
def test_peek_reads_both_licence_forms(fp):
    lic = peek(_licence(fp))
    assert (lic.id, lic.business, lic.updates_until) == ("lic-1", "Mama Njeri Shop", date(2027, 12, 14))


async def test_add_list_update_and_reject_duplicates(session):  # noqa: F811
    text = _licence("0123456789abcdef0123")
    row = await add_licence(LicenceIn(licence=text, contact_phone="0712", price=35000), session, _Admin())
    assert row.business == "Mama Njeri Shop" and row.status == "active"
    with pytest.raises(HTTPException) as e:
        await add_licence(LicenceIn(licence=text), session, _Admin())
    assert e.value.status_code == 409
    with pytest.raises(HTTPException) as e:
        await add_licence(LicenceIn(licence="rubbish"), session, _Admin())
    assert e.value.status_code == 400
    await update_licence(row.id, LicenceUpdate(status="revoked"), session, _Admin())
    logged = (await session.execute(select(PlatformAuditLog.action))).scalars().all()
    assert sorted(logged) == ["licence.record", "licence.update"]
    assert [r.status for r in await list_licences(session, _Admin())] == ["revoked"]
    with pytest.raises(HTTPException):
        await update_licence(row.id, LicenceUpdate(status="oops"), session, _Admin())
