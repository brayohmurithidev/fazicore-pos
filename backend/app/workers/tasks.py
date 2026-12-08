import asyncio
import logging
from datetime import UTC, datetime

import redis.asyncio as aioredis
from celery.schedules import crontab
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.workers.celery_app import celery_app

log = logging.getLogger(__name__)


@celery_app.task
def send_sms_receipt(phone: str, message: str) -> dict:
    # Placeholder — wire to SMS provider (e.g. Africa's Talking) when ready
    return {"status": "queued", "phone": phone}


@celery_app.task
def generate_report(org_id: int, report_type: str) -> dict:
    # Placeholder — async report generation
    return {"status": "queued", "org_id": org_id, "type": report_type}


async def _with_session(fn):
    # Fresh engine per run: each asyncio.run() gets its own loop, and pooled
    # asyncpg connections can't be reused across loops.
    engine = create_async_engine(settings.app_database_url, poolclass=NullPool)
    try:
        async with async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)() as session:
            result = await fn(session)
            await session.commit()
            return result
    finally:
        await engine.dispose()


@celery_app.task
def trial_expiry() -> dict:
    """Overnight: start idle trials, drop finished trials to the free plan."""
    from app.services import trial

    result = asyncio.run(_with_session(lambda s: trial.run_expiry(s, datetime.now(UTC))))
    log.info("trial_expiry %s", result)
    return result


@celery_app.task
def trial_reminders() -> dict:
    """Morning: SMS shops with 4 days / 1 day left."""
    from app.services import trial

    async def go():
        r = aioredis.from_url(settings.REDIS_URL, decode_responses=True)
        try:
            return await _with_session(lambda s: trial.send_reminders(s, r, datetime.now(UTC)))
        finally:
            await r.aclose()

    sent = asyncio.run(go())
    log.info("trial_reminders sent=%s", sent)
    return {"sent": sent}


# Times are Africa/Nairobi (celery_app timezone). Expiry runs while shops are closed.
celery_app.conf.beat_schedule = {
    "trial-expiry-nightly": {"task": "app.workers.tasks.trial_expiry", "schedule": crontab(hour=3, minute=0)},
    "trial-reminders-morning": {"task": "app.workers.tasks.trial_reminders", "schedule": crontab(hour=9, minute=0)},
}
