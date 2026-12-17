import re

_PIN_RE = re.compile(r"^[AP]\d{9}[A-Z]$")


def clean_kra_pin(value: str | None) -> str | None:
    """Normalise a customer's KRA PIN (e.g. ' a123456789z ' -> 'A123456789Z'). Empty means none."""
    if value is None:
        return None
    pin = re.sub(r"\s+", "", value).upper()
    if not pin:
        return None
    if not _PIN_RE.match(pin):
        raise ValueError("KRA PIN must be a letter A or P, nine digits, then a letter")
    return pin
