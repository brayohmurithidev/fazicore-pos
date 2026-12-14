"""Who is calling: which app (phone, desktop, web) and from which address, for the audit trail."""
from contextvars import ContextVar

_ctx: ContextVar[dict] = ContextVar("client_ctx", default={})

_KNOWN = {"phone", "desktop", "web"}


def set_client(source: str | None, ip: str | None) -> None:
    s = (source or "").strip().lower()
    _ctx.set({"source": s if s in _KNOWN else None, "ip": (ip or "")[:64] or None})


def audit_extra() -> dict:
    """{'source': 'phone', 'ip': '41.x.x.x'} for whatever is known about the current request."""
    return {k: v for k, v in _ctx.get().items() if v}
