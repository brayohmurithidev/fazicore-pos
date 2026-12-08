"""Self-serve signup: OTP, abuse limits, and the trial org it creates."""
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.models  # noqa: F401
from app.core.database import Base
from app.models.branch import Branch
from app.models.category import Category
from app.models.organization import Organization, OrgType
from app.models.subscription import Plan, Subscription, SubscriptionStatus
from app.models.trial_claim import TrialClaim
from app.models.user import User, UserRole
from app.services import signup as svc
from app.services.sms.base import SmsResult


class FakeRedis:
    def __init__(self):
        self.d: dict[str, str] = {}
        self.ttls: dict[str, int] = {}

    async def incr(self, k):
        self.d[k] = str(int(self.d.get(k, 0)) + 1)
        return int(self.d[k])

    async def expire(self, k, s):
        self.ttls[k] = s

    async def ttl(self, k):
        return self.ttls.get(k, 100)

    async def set(self, k, v, ex=None, nx=False):
        if nx and k in self.d:
            return None
        self.d[k] = v
        if ex:
            self.ttls[k] = ex
        return True

    async def get(self, k):
        return self.d.get(k)

    async def delete(self, *ks):
        for k in ks:
            self.d.pop(k, None)


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    tables = [t for t in Base.metadata.sorted_tables if not t.name.startswith("etims")]
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=tables)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        s.add(Plan(name="Starter", slug="starter", trial_days=14, max_users=5, max_products=500, max_branches=1))
        await s.flush()
        yield s
    await engine.dispose()


@pytest.fixture
def sms(monkeypatch):
    sent = []

    async def fake(to, message):
        sent.append((to, message))
        return SmsResult(True, "fake")

    monkeypatch.setattr(svc, "send_sms", fake)
    return sent


def _code(sent):
    return sent[-1][1].split("code is ")[1][:6]


async def _verified(session, redis, sms, phone="0712345678"):
    await svc.request_otp(session, redis, phone, "1.1.1.1")
    return await svc.verify_otp(redis, phone, _code(sms))


async def _complete(session, redis, token, phone="0712345678", device="dev1", name="Mama Shop"):
    return await svc.complete_signup(
        session, redis, signup_token=token, phone=phone, business_name=name,
        business_type=OrgType.SHOP, owner_name="Jane", pin="1234", device_id=device,
    )


async def test_happy_path_creates_everything(session, sms):
    r = FakeRedis()
    token = await _verified(session, r, sms)
    out = await _complete(session, r, token)
    org = out["org"]
    assert org.slug == "mama-shop" and org.custom_units and out["preset"]["categories"]
    assert (await session.scalar(select(Branch).where(Branch.org_id == org.id))).name == "Main"
    owner = await session.scalar(select(User).where(User.org_id == org.id))
    assert owner.role == UserRole.ADMIN and owner.pin_hash != "1234"
    sub = await session.scalar(select(Subscription).where(Subscription.organization_id == org.id))
    assert sub.status == SubscriptionStatus.TRIALING
    assert len((await session.scalars(select(Category).where(Category.org_id == org.id))).all()) == len(out["preset"]["categories"])
    assert out["access_token"] and out["refresh_token"]


async def test_token_is_single_use(session, sms):
    r = FakeRedis()
    token = await _verified(session, r, sms)
    await _complete(session, r, token)
    with pytest.raises(svc.SignupError):
        await _complete(session, r, token, name="Other")


async def test_second_trial_for_same_phone_blocked(session, sms):
    r = FakeRedis()
    await _complete(session, r, await _verified(session, r, sms))
    with pytest.raises(svc.SignupError) as e:
        await svc.request_otp(session, r, "+254712345678", "9.9.9.9")
    assert e.value.status_code == 409


async def test_wrong_code_locks_after_five(session, sms):
    r = FakeRedis()
    await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    for _ in range(5):
        with pytest.raises(svc.SignupError):
            await svc.verify_otp(r, "0712345678", "000000" if _code(sms) != "000000" else "111111")
    with pytest.raises(svc.SignupError) as e:
        await svc.verify_otp(r, "0712345678", _code(sms))
    assert e.value.status_code == 429


async def test_resend_gap_and_phone_limit(session, sms):
    r = FakeRedis()
    await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    with pytest.raises(svc.SignupError) as e:
        await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    assert e.value.status_code == 429
    r.d.pop(f"su:gap:{svc._h('254712345678')}")
    await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    r.d.pop(f"su:gap:{svc._h('254712345678')}")
    await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    r.d.pop(f"su:gap:{svc._h('254712345678')}")
    with pytest.raises(svc.SignupError):
        await svc.request_otp(session, r, "0712345678", "1.1.1.1")  # 4th in the hour


async def test_ip_limit(session, sms):
    r = FakeRedis()
    for i in range(svc.IP_PER_HOUR):
        await svc.request_otp(session, r, f"07120000{i:02d}", "5.5.5.5")
    with pytest.raises(svc.SignupError) as e:
        await svc.request_otp(session, r, "0799999999", "5.5.5.5")
    assert e.value.status_code == 429


async def test_device_trial_limit(session, sms):
    r = FakeRedis()
    for i in range(2):
        ph = f"07100000{i:02d}"
        await _complete(session, r, await _verified(session, r, sms, ph), phone=ph, name=f"Shop {i}")
    ph = "0710000099"
    with pytest.raises(svc.SignupError) as e:
        await _complete(session, r, await _verified(session, r, sms, ph), phone=ph, name="Shop 3")
    assert e.value.status_code == 409
    assert await session.scalar(select(TrialClaim.id).where(TrialClaim.phone_hash == svc._h("254" + ph[1:]))) is None


async def test_token_bound_to_phone(session, sms):
    r = FakeRedis()
    token = await _verified(session, r, sms, "0712345678")
    with pytest.raises(svc.SignupError):
        await _complete(session, r, token, phone="0722222222")


async def test_slug_collision_gets_suffix(session, sms):
    r = FakeRedis()
    a = await _complete(session, r, await _verified(session, r, sms, "0711111111"), phone="0711111111", device="a")
    b = await _complete(session, r, await _verified(session, r, sms, "0722222222"), phone="0722222222", device="b")
    assert a["org"].slug == "mama-shop" and b["org"].slug.startswith("mama-shop-")


async def test_sms_failure_does_not_burn_phone(session, monkeypatch):
    async def bad(to, m):
        return SmsResult(False, "fake", error="x")
    monkeypatch.setattr(svc, "send_sms", bad)
    r = FakeRedis()
    with pytest.raises(svc.SignupError) as e:
        await svc.request_otp(session, r, "0712345678", "1.1.1.1")
    assert e.value.status_code == 502
    assert not any(k.startswith("su:otp") or k.startswith("su:gap") for k in r.d)


async def test_missing_plan_is_a_clear_error(session, sms, monkeypatch):
    monkeypatch.setattr(svc.settings, "SIGNUP_TRIAL_PLAN_SLUG", "nope")
    r = FakeRedis()
    with pytest.raises(svc.SignupError) as e:
        await _complete(session, r, await _verified(session, r, sms))
    assert e.value.status_code == 503


async def test_owner_is_texted_the_business_slug(session, sms):
    r = FakeRedis()
    token = await _verified(session, r, sms)
    res = await _complete(session, r, token)
    to, message = sms[-1]
    assert res["org"].slug in message
    assert "Jane" in message


async def test_signup_succeeds_even_if_welcome_sms_fails(session, sms, monkeypatch):
    r = FakeRedis()
    token = await _verified(session, r, sms)

    async def boom(to, message):
        raise RuntimeError("provider down")

    monkeypatch.setattr(svc, "send_sms", boom)
    res = await _complete(session, r, token)
    assert res["org"].slug
