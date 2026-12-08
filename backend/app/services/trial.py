"""Trial lifecycle.

* The 14-day clock starts at the first sale (or after TRIAL_IDLE_DAYS of silence).
* Reminders by SMS when 4 days and 1 day remain.
* At the end the shop drops to the free plan. Nothing is locked or deleted, and
  the job runs overnight, never mid-trading.
"""
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.organization import Organization, OrgStatus, SubscriptionPlan
from app.models.subscription import BillingInterval, Plan, Subscription, SubscriptionStatus
from app.services.sms import send_sms

log = logging.getLogger(__name__)

REMINDER_DAYS = (4, 1)
FREE_PERIOD_DAYS = 3650


async def _subscription(session: AsyncSession, org_id: int) -> Subscription | None:
    return await session.scalar(select(Subscription).where(Subscription.organization_id == org_id).limit(1))


async def start_trial(session: AsyncSession, org: Organization, now: datetime | None = None) -> None:
    now = now or datetime.now(UTC)
    sub = await _subscription(session, org.id)
    plan = await session.get(Plan, sub.plan_id) if sub else None
    end = now + timedelta(days=(plan.trial_days if plan and plan.trial_days else 14))
    org.trial_ends_at = end
    if sub:
        sub.current_period_start = now
        sub.current_period_end = end
    await session.flush()


async def start_trial_on_first_sale(session: AsyncSession, org: Organization) -> None:
    """Called after a sale is recorded. Cheap no-op for everyone but a fresh trial."""
    if org.status == OrgStatus.TRIAL and org.trial_ends_at is None:
        await start_trial(session, org)


def _ends(org: Organization) -> datetime:
    e = org.trial_ends_at
    return e if e.tzinfo else e.replace(tzinfo=UTC)


async def start_idle_trials(session: AsyncSession, now: datetime) -> int:
    cutoff = now - timedelta(days=settings.TRIAL_IDLE_DAYS)
    rows = (await session.scalars(
        select(Organization).where(
            Organization.status == OrgStatus.TRIAL,
            Organization.trial_ends_at.is_(None),
            Organization.created_at <= cutoff,
        )
    )).all()
    for org in rows:
        await start_trial(session, org, now)
    return len(rows)


async def downgrade_expired(session: AsyncSession, now: datetime) -> list[Organization]:
    free = await session.scalar(select(Plan).where(Plan.slug == settings.FREE_PLAN_SLUG, Plan.is_active.is_(True)))
    if not free:
        log.error("Free plan %r missing or inactive: expired trials left untouched", settings.FREE_PLAN_SLUG)
        return []
    rows = (await session.scalars(
        select(Organization).where(
            Organization.status == OrgStatus.TRIAL,
            Organization.trial_ends_at.is_not(None),
            Organization.trial_ends_at <= now,
        )
    )).all()
    done = []
    for org in rows:
        sub = await _subscription(session, org.id)
        if sub is None:
            sub = Subscription(organization_id=org.id, plan_id=free.id, status=SubscriptionStatus.ACTIVE,
                               billing_interval=BillingInterval.MONTHLY, current_period_start=now,
                               current_period_end=now + timedelta(days=FREE_PERIOD_DAYS))
            session.add(sub)
        sub.plan_id = free.id
        sub.status = SubscriptionStatus.ACTIVE
        sub.current_period_start = now
        sub.current_period_end = now + timedelta(days=FREE_PERIOD_DAYS)
        org.status = OrgStatus.ACTIVE
        org.max_users, org.max_products, org.max_branches = free.max_users, free.max_products, free.max_branches
        try:
            org.plan = SubscriptionPlan(free.slug)
        except ValueError:
            pass
        done.append(org)
    await session.flush()
    return done


def reminder_text(org_name: str, days_left: int) -> str:
    when = "tomorrow" if days_left <= 1 else f"in {days_left} days"
    return (f"Fazistore: your free trial for {org_name} ends {when}. "
            "Keep selling on the Free plan or upgrade anytime in Settings.")


def expired_text(org_name: str) -> str:
    return (f"Fazistore: your trial for {org_name} has ended. You are now on the Free plan and "
            "all your data is safe. Upgrade anytime in Settings to unlock more.")


async def send_reminders(session: AsyncSession, redis, now: datetime) -> int:
    rows = (await session.scalars(
        select(Organization).where(Organization.status == OrgStatus.TRIAL, Organization.trial_ends_at.is_not(None))
    )).all()
    sent = 0
    for org in rows:
        days_left = -(-int((_ends(org) - now).total_seconds()) // 86400)  # ceil
        if days_left not in REMINDER_DAYS or not org.phone:
            continue
        if not await redis.set(f"trial:rem:{org.id}:{days_left}", "1", nx=True, ex=3 * 86400):
            continue
        res = await send_sms(org.phone, reminder_text(org.name, days_left))
        if res.ok:
            sent += 1
        else:
            await redis.delete(f"trial:rem:{org.id}:{days_left}")  # try again tomorrow
            log.warning("Trial reminder SMS failed for org %s: %s", org.id, res.error)
    return sent


async def run_expiry(session: AsyncSession, now: datetime) -> dict:
    started = await start_idle_trials(session, now)
    downgraded = await downgrade_expired(session, now)
    notified = 0
    for org in downgraded:
        if org.phone and (await send_sms(org.phone, expired_text(org.name))).ok:
            notified += 1
    return {"idle_started": started, "downgraded": len(downgraded), "notified": notified}
