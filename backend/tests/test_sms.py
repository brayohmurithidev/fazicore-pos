import asyncio

import httpx
import pytest

from app.services.sms import SmsError, normalize_msisdn
from app.services.sms.advanta import AdvantaProvider


def _provider(handler):
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return AdvantaProvider("k", "p", "FAZI", "https://sms.example/api/services/", client=client)


def run(coro):
    return asyncio.run(coro)


def test_normalize():
    assert normalize_msisdn("0712 345 678") == "254712345678"
    assert normalize_msisdn("+254712345678") == "254712345678"
    assert normalize_msisdn("712345678") == "254712345678"
    with pytest.raises(SmsError):
        normalize_msisdn("12")


def test_advanta_success_and_request_shape():
    seen = {}

    def handler(req: httpx.Request):
        seen["url"] = str(req.url)
        seen["body"] = req.read()
        return httpx.Response(200, json={"responses": [{"response-code": 200, "mobile": "254712345678", "messageid": 77}]})

    r = run(_provider(handler).send("254712345678", "hi"))
    assert r.ok and r.message_id == "77"
    assert seen["url"] == "https://sms.example/api/services/sendsms"
    assert b'"partnerID":"p"' in seen["body"].replace(b" ", b"") and b'"shortcode":"FAZI"' in seen["body"].replace(b" ", b"")


def test_advanta_errors():
    bad = _provider(lambda req: httpx.Response(200, json={"response-code": 1006, "response-description": "Invalid credentials"}))
    r = run(bad.send("254712345678", "x"))
    assert not r.ok and r.error_code == "1006" and not r.retryable

    busy = _provider(lambda req: httpx.Response(200, json={"response-code": 4090, "response-description": "Internal Error"}))
    assert run(busy.send("254712345678", "x")).retryable

    def boom(req):
        raise httpx.ConnectError("down")
    r = run(_provider(boom).send("254712345678", "x"))
    assert not r.ok and r.retryable


def test_advanta_requires_config():
    with pytest.raises(ValueError):
        AdvantaProvider("", "p", "s", "u")
