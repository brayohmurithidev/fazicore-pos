"""POST /mpesa/credentials/{env}/test: verifies keys via a Daraja token call."""
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest
import pytest_asyncio
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1 import mpesa as mpesa_api
from app.core.database import Base
from app.models.mpesa import MpesaCredentials, MpesaEnvironment
from app.models.organization import Organization
from app.services.mpesa import DarajaClient, encrypt_credential


@pytest_asyncio.fixture
async def session():
    engine = create_async_engine(
        "sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    async with engine.begin() as conn:
        await conn.run_sync(
            Base.metadata.create_all,
            tables=[Organization.__table__, MpesaCredentials.__table__],
        )
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme")
        s.add(org)
        await s.flush()
        s.add(MpesaCredentials(
            org_id=org.id, environment=MpesaEnvironment.SANDBOX, shortcode="174379",
            consumer_key_enc=encrypt_credential("k"), consumer_secret_enc=encrypt_credential("s"),
            passkey_enc=encrypt_credential("p"), is_live=True, callback_key="ck",
        ))
        await s.commit()
        yield s, SimpleNamespace(org_id=org.id)
    await engine.dispose()


def _status_error(code: int) -> httpx.HTTPStatusError:
    req = httpx.Request("GET", "https://x")
    return httpx.HTTPStatusError("e", request=req, response=httpx.Response(code, request=req))


async def _run(session, env, side_effect=None):
    s, user = session
    with patch.object(DarajaClient, "get_access_token", AsyncMock(side_effect=side_effect, return_value="tok")):
        return await mpesa_api.test_credentials(env, user, s)


@pytest.mark.asyncio
async def test_ok(session):
    r = await _run(session, MpesaEnvironment.SANDBOX)
    assert r["ok"] is True


@pytest.mark.asyncio
async def test_rejected_keys(session):
    r = await _run(session, MpesaEnvironment.SANDBOX, _status_error(400))
    assert r["ok"] is False and "rejected" in r["message"]


@pytest.mark.asyncio
async def test_unreachable(session):
    r = await _run(session, MpesaEnvironment.SANDBOX, httpx.ConnectError("x"))
    assert r["ok"] is False and "reach" in r["message"]


@pytest.mark.asyncio
async def test_no_saved_keys(session):
    with pytest.raises(HTTPException) as e:
        await _run(session, MpesaEnvironment.PRODUCTION)
    assert e.value.status_code == 404
