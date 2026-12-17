"""Owner can change business name, phone and email; others cannot."""
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1 import org as org_api
from app.core.database import Base
from app.models.audit_log import AuditLog
from app.models.branch import Branch
from app.models.organization import Organization
from app.models.product import Product
from app.models.user import User, UserRole


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[Organization.__table__, Branch.__table__, User.__table__, Product.__table__, AuditLog.__table__])
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme")
        s.add(org)
        await s.flush()
        admin = User(org_id=org.id, name="Admin", pin_hash="x", role=UserRole.ADMIN, is_active=True)
        mgr = User(org_id=org.id, name="Mgr", pin_hash="x", role=UserRole.MANAGER, is_active=True)
        s.add_all([admin, mgr])
        await s.commit()
        yield s, org, admin, mgr
    await engine.dispose()


@pytest.mark.asyncio
async def test_admin_changes_business_details(db):
    s, org, admin, _ = db
    out = await org_api.update_org_settings(
        org_api.OrgSettingsUpdate(name=" Mama Pima Shop ", phone="0712 345 678", email="a@b.co"), s, admin
    )
    assert out.name == "Mama Pima Shop"
    assert out.phone == "0712 345 678"
    assert out.email == "a@b.co"
    # The change is recorded in the audit log with old and new values.
    from sqlalchemy import select
    rows = (await s.execute(select(AuditLog))).scalars().all()
    assert [r.action for r in rows] == ["org.profile_changed"]
    assert rows[0].details["changes"]["name"] == ["Acme", "Mama Pima Shop"]
    assert rows[0].user_name == "Admin"


@pytest.mark.asyncio
async def test_manager_cannot_change_business_details_but_can_change_currency(db):
    s, org, _, mgr = db
    with pytest.raises(HTTPException) as e:
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(name="Hacked"), s, mgr)
    assert e.value.status_code == 403
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(currency="usd"), s, mgr)
    assert out.currency == "USD"
    assert out.name == "Acme"


@pytest.mark.asyncio
async def test_name_cannot_be_blank(db):
    s, org, admin, _ = db
    with pytest.raises(HTTPException) as e:
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(name="  "), s, admin)
    assert e.value.status_code == 422


@pytest.mark.asyncio
async def test_business_switches_are_admin_only_merged_and_audited(db):
    s, org, admin, mgr = db
    with pytest.raises(HTTPException) as e:
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"credit": False}), s, mgr)
    assert e.value.status_code == 403
    with pytest.raises(HTTPException) as e:
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"nonsense": True}), s, admin)
    assert e.value.status_code == 422
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"credit": False}), s, admin)
    assert out.business_settings == {"credit": False}
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"cash": True}), s, admin)
    assert out.business_settings == {"credit": False, "cash": True}  # merged, not replaced
    from sqlalchemy import select
    rows = (await s.execute(select(AuditLog))).scalars().all()
    assert [r.action for r in rows] == ["org.business_settings_changed"] * 2


@pytest.mark.asyncio
async def test_receipt_settings_switches_and_footer_text(db):
    s, org, admin, _ = db
    out = await org_api.update_org_settings(
        org_api.OrgSettingsUpdate(business_settings={"receipt_phone": False, "receipt_footer": "  Karibu tena!  "}), s, admin)
    assert out.business_settings == {"receipt_phone": False, "receipt_footer": "Karibu tena!"}
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_website": "www.acme.co.ke"}), s, admin)
    assert out.business_settings["receipt_website"] == "www.acme.co.ke"
    with pytest.raises(HTTPException) as e:  # a switch must be true/false
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_email": "yes"}), s, admin)
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:  # footer is capped
        await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_footer": "x" * 121}), s, admin)
    assert e.value.status_code == 422


@pytest.mark.asyncio
async def test_logo_must_be_a_small_png_and_audit_does_not_store_the_image(db):
    s, org, admin, _ = db
    logo = "data:image/png;base64," + "A" * 500
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_logo": logo, "show_logo": True}), s, admin)
    assert out.business_settings["receipt_logo"] == logo
    for bad in ("data:image/jpeg;base64,AAAA", "data:image/png;base64," + "A" * 60_000):
        with pytest.raises(HTTPException) as e:
            await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_logo": bad}), s, admin)
        assert e.value.status_code == 422
    out = await org_api.update_org_settings(org_api.OrgSettingsUpdate(business_settings={"receipt_logo": ""}), s, admin)  # remove
    assert out.business_settings["receipt_logo"] == ""
    from sqlalchemy import select
    rows = (await s.execute(select(AuditLog))).scalars().all()
    assert all(len(str(r.details)) < 2000 for r in rows)
