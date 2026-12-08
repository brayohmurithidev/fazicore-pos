"""Advanta SMS adapter (https://developers.advantasms.com/sms-api/send-sms.html).

POST {base}/sendsms with JSON {apikey, partnerID, message, shortcode, mobile}.
Success: {"responses": [{"response-code": 200, "mobile": ..., "messageid": ...}]}
Failure: {"response-code": 1006, "response-description": "Invalid credentials"}
"""
import httpx

from app.services.sms.base import SmsProvider, SmsResult

# Codes where trying again later can work (system/internal errors, low credit is not).
_RETRYABLE = {"1005", "1007", "4090"}


class AdvantaProvider(SmsProvider):
    name = "advanta"

    def __init__(
        self,
        api_key: str,
        partner_id: str,
        sender_id: str,
        base_url: str,
        client: httpx.AsyncClient | None = None,
        timeout: float = 10.0,
    ):
        if not (api_key and partner_id and sender_id and base_url):
            raise ValueError("Advanta needs ADVANTA_API_KEY, ADVANTA_PARTNER_ID, ADVANTA_SENDER_ID and ADVANTA_BASE_URL")
        self._key, self._partner, self._sender = api_key, partner_id, sender_id
        self._url = base_url.rstrip("/") + "/sendsms"
        self._client = client
        self._timeout = timeout

    async def send(self, to: str, message: str) -> SmsResult:
        body = {
            "apikey": self._key,
            "partnerID": self._partner,
            "message": message,
            "shortcode": self._sender,
            "mobile": to,
        }
        try:
            if self._client is not None:
                r = await self._client.post(self._url, json=body, timeout=self._timeout)
            else:
                async with httpx.AsyncClient() as c:
                    r = await c.post(self._url, json=body, timeout=self._timeout)
        except httpx.HTTPError as e:
            return SmsResult(False, self.name, error=f"network: {type(e).__name__}", retryable=True)

        try:
            data = r.json()
        except ValueError:
            return SmsResult(False, self.name, error=f"bad response (HTTP {r.status_code})", retryable=r.status_code >= 500)

        item = data["responses"][0] if isinstance(data.get("responses"), list) and data["responses"] else data
        code = str(item.get("response-code", ""))
        if code == "200":
            return SmsResult(True, self.name, message_id=str(item.get("messageid")) if item.get("messageid") is not None else None)
        return SmsResult(
            False, self.name, error_code=code or None,
            error=item.get("response-description") or "unknown error",
            retryable=code in _RETRYABLE,
        )
