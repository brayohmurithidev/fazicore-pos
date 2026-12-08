"""Trial lifecycle: clock starts at first sale, reminders, fall to free plan."""
from datetime import UTC, datetime, timedelta

import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.core.database import Base
from app.models.organization import Organization, OrgStatus
from app.models.subscription import Plan, Subscription, SubscriptionStatus, BillingInterval
from app.services import trial
from app.services.sms.base import SmsResult
from tests.test_signup import FakeRedis
import pytest

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


@pytest.fixture
def sms(monkeypatch):
    sent = []

    async def fake(to, message):
        sent.append((to, message))
        return SmsResult(True, "fake")

    monkeypatch.setattr(trial, "send_sms", fake)
    return sent


async def _org(session, ends=None, created=None, slug="shop"):
    starter = await session.scalar(select(Plan).where(Plan.slug == "starter"))
    if not starter:
        starter = Plan(name="Starter", slug="starter", trial_days=14, max_users=5, max_products=500, max_branches=1)
        session.add(starter)
        await session.flush()
    org = Organization(name="Mama Shop", slug=slug, status=OrgStatus.TRIAL,
                       phone="254712345678", trial_ends_at=ends)
    session.add(org)
    await session.flush()
    if created:
        org.created_at = created
    session.add(Subscription(organization_id=org.id, plan_id=starter.id, status=SubscriptionStatus.TRIALING,
                             billing_interval=BillingInterval.MONTHLY, current_period_start=NOW,
                             current_period_end=NOW + timedelta(days=28)))
    await session.flush()
    return org


async def _free(session):
    session.add(Plan(name="Free", slug="free", trial_days=0, max_users=1, max_products=100, max_branches=1))
    await session.flush()


async def test_first_sale_starts_clock_once(session):
    org = await _org(session)
    await trial.start_trial_on_first_sale(session, org)
    first = org.trial_ends_at
    assert first is not None
    await trial.start_trial_on_first_sale(session, org)
    assert org.trial_ends_at == first


async def test_idle_trial_starts_after_idle_days(session):
    old = await _org(session, created=NOW - timedelta(days=20), slug="old")
    new = await _org(session, created=NOW - timedelta(days=2), slug="new")
    assert await trial.start_idle_trials(session, NOW) == 1
    assert old.trial_ends_at is not None and new.trial_ends_at is None


async def test_downgrade_to_free(session):
    await _free(session)
    org = await _org(session, ends=NOW - timedelta(hours=1))
    live = await _org(session, ends=NOW + timedelta(days=2), slug="live")
    out = await trial.downgrade_expired(session, NOW)
    assert out == [org]
    assert org.status == OrgStatus.ACTIVE and org.max_products == 100
    assert live.status == OrgStatus.TRIAL


async def test_missing_free_plan_is_noop(session):
    org = await _org(session, ends=NOW - timedelta(hours=1))
    assert await trial.downgrade_expired(session, NOW) == []
    assert org.status == OrgStatus.TRIAL


async def test_reminders_once_per_milestone(session, sms):
    await _org(session, ends=NOW + timedelta(days=4))
    r = FakeRedis()
    assert await trial.send_reminders(session, r, NOW) == 1
    assert await trial.send_reminders(session, r, NOW) == 0
    assert "4 days" in sms[0][1]


async def test_reminder_not_sent_other_days(session, sms):
    await _org(session, ends=NOW + timedelta(days=9))
    assert await trial.send_reminders(session, FakeRedis(), NOW) == 0


async def test_expiry_run_notifies(session, sms):
    await _free(session)
    await _org(session, ends=NOW - timedelta(minutes=5))
    out = await trial.run_expiry(session, NOW)
    assert out["downgraded"] == 1 and out["notified"] == 1
