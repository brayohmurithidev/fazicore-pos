"""Provider-agnostic SMS interface. Callers depend on this, never on a vendor."""
from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class SmsResult:
    ok: bool
    provider: str
    message_id: str | None = None
    error_code: str | None = None
    error: str | None = None
    # True when retrying later could succeed (network error, provider 5xx / busy).
    retryable: bool = False


class SmsError(Exception):
    pass


def normalize_msisdn(raw: str, default_country: str = "254") -> str:
    """Return digits-only international number, e.g. 0712345678 -> 254712345678."""
    digits = "".join(c for c in raw if c.isdigit())
    if raw.strip().startswith("+") or digits.startswith(default_country):
        out = digits
    elif digits.startswith("0"):
        out = default_country + digits[1:]
    else:
        out = default_country + digits
    if not (11 <= len(out) <= 15):
        raise SmsError(f"Invalid phone number: {raw!r}")
    return out


class SmsProvider(ABC):
    name: str

    @abstractmethod
    async def send(self, to: str, message: str) -> SmsResult:
        """Send one message. Must not raise for provider-side failures; return SmsResult."""
