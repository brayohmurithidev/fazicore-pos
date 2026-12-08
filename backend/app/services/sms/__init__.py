from app.core.config import settings
from app.services.sms.base import SmsError, SmsProvider, SmsResult, normalize_msisdn

__all__ = ["SmsError", "SmsProvider", "SmsResult", "get_provider", "normalize_msisdn", "send_sms"]


def get_provider() -> SmsProvider:
    """Pick the provider from SMS_PROVIDER. Add new vendors here only."""
    name = (settings.SMS_PROVIDER or "console").lower()
    if name == "advanta":
        from app.services.sms.advanta import AdvantaProvider
        return AdvantaProvider(
            settings.ADVANTA_API_KEY, settings.ADVANTA_PARTNER_ID,
            settings.ADVANTA_SENDER_ID, settings.ADVANTA_BASE_URL,
        )
    if name == "console":
        from app.services.sms.console import ConsoleProvider
        return ConsoleProvider()
    raise SmsError(f"Unknown SMS_PROVIDER {name!r}")


async def send_sms(to: str, message: str) -> SmsResult:
    return await get_provider().send(normalize_msisdn(to), message)
