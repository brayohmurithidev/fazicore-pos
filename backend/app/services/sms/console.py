import logging

from app.services.sms.base import SmsProvider, SmsResult

log = logging.getLogger("sms.console")


class ConsoleProvider(SmsProvider):
    """Dev provider: logs instead of sending."""

    name = "console"

    async def send(self, to: str, message: str) -> SmsResult:
        log.warning("SMS to %s: %s", to, message)
        return SmsResult(ok=True, provider=self.name, message_id="console")
