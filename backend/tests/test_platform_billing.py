"""Plan purchase: only a verified, correctly-priced Paystack payment activates a plan."""
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.core.database import Base
from app.models.invoice import SubscriptionInvoice
from app.models.organization import Organization, OrgStatus
from app.models.subscription import Plan, Subscription, SubscriptionStatus
from app.services import platform_billing as pb


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


async def _setup(session):
    plan = Plan(name="Starter", slug="starter", price_monthly=499, price_annual=4990, trial_days=14,
                max_users=3, max_products=1000, max_branches=1)
    org = Organization(name="Mama Shop", slug="mama", status=OrgStatus.TRIAL)
    session.add_all([plan, org])
    await session.flush()
    return org, plan


def _tx(org, amount=49900, status="success", interval="monthly", slug="starter"):
    return {"status": status, "amount": amount, "currency": "KES",
            "metadata": {"org_id": org.id, "plan_slug": slug, "interval": interval}}


async def test_paid_activates_plan_and_ends_trial(session):
    org, plan = await _setup(session)
    ref = f"SUB-{org.id}-AAA"
    assert await pb.apply_verified_payment(session, ref, _tx(org)) == "activated"
    sub = await session.scalar(select(Subscription).where(Subscription.organization_id == org.id))
    assert sub.status == SubscriptionStatus.ACTIVE and sub.plan_id == plan.id
    assert org.status == OrgStatus.ACTIVE and org.trial_ends_at is None
    assert org.max_users == 3 and org.max_products == 1000


async def test_same_reference_applies_once(session):
    org, _ = await _setup(session)
    ref = f"SUB-{org.id}-AAA"
    assert await pb.apply_verified_payment(session, ref, _tx(org)) == "activated"
    assert await pb.apply_verified_payment(session, ref, _tx(org)) == "already_applied"
    assert await session.scalar(select(func.count()).select_from(SubscriptionInvoice)) == 1


async def test_unpaid_does_nothing(session):
    org, _ = await _setup(session)
    assert await pb.apply_verified_payment(session, f"SUB-{org.id}-A", _tx(org, status="abandoned")) == "not_paid"
    assert await session.scalar(select(func.count()).select_from(Subscription)) == 0


async def test_wrong_amount_rejected(session):
    org, _ = await _setup(session)
    with pytest.raises(pb.BillingError):
        await pb.apply_verified_payment(session, f"SUB-{org.id}-A", _tx(org, amount=100))


async def test_reference_for_another_org_rejected(session):
    org, _ = await _setup(session)
    with pytest.raises(pb.BillingError):
        await pb.apply_verified_payment(session, f"SUB-{org.id + 1}-A", _tx(org))


async def test_annual_gets_365_days(session):
    org, _ = await _setup(session)
    await pb.apply_verified_payment(session, f"SUB-{org.id}-Y", _tx(org, amount=499000, interval="annual"))
    sub = await session.scalar(select(Subscription).where(Subscription.organization_id == org.id))
    assert (sub.current_period_end - sub.current_period_start).days == 365


async def test_declined_card_reports_failed(session):
    org, _ = await _setup(session)
    assert await pb.apply_verified_payment(session, f"SUB-{org.id}-F", _tx(org, status="failed")) == "failed"
    assert await session.scalar(select(func.count()).select_from(Subscription)) == 0
