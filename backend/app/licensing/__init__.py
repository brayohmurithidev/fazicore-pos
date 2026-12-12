"""Offline licences: a signed claim that this business may run this edition on this device.

A licence is `<payload>.<signature>`, both base64url. The payload is canonical JSON (sorted keys,
no spaces) and the signature is Ed25519 over those exact bytes. The private key never leaves the
issuer (Fazilabs); apps carry only the public key and verify with no internet.
"""
from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from datetime import date, datetime, timezone

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

VERSION = 1


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def canonical(payload: dict) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()


def generate_keypair() -> tuple[str, str]:
    """(private_key, public_key), both base64url raw 32-byte keys."""
    k = Ed25519PrivateKey.generate()
    priv = k.private_bytes(
        serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption()
    )
    pub = k.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return _b64e(priv), _b64e(pub)


def make_request_code(fingerprint: str, platform: str, app_version: str = "") -> str:
    """What the customer's device shows and sends to Fazilabs to get an activation code."""
    return _b64e(canonical({"fp": fingerprint, "platform": platform, "app": app_version}))


def read_request_code(code: str) -> dict:
    d = json.loads(_b64d(code.strip()))
    if not d.get("fp") or d.get("platform") not in ("windows", "android"):
        raise ValueError("Not a valid request code")
    return d


def issue(private_key: str, *, business: str, fingerprint: str, platform: str,
          updates_until: date, licence_id: str, issued_at: date | None = None) -> str:
    payload = {
        "v": VERSION,
        "id": licence_id,
        "business": business,
        "fp": fingerprint,
        "platform": platform,
        "issued": (issued_at or datetime.now(timezone.utc).date()).isoformat(),
        "updates_until": updates_until.isoformat(),
    }
    body = canonical(payload)
    sig = Ed25519PrivateKey.from_private_bytes(_b64d(private_key)).sign(body)
    return f"{_b64e(body)}.{_b64e(sig)}"


@dataclass
class Licence:
    id: str
    business: str
    fingerprint: str
    platform: str
    issued: date
    updates_until: date


class LicenceError(ValueError):
    pass


def verify(public_key: str, licence: str, *, fingerprint: str | None = None,
           platform: str | None = None) -> Licence:
    """Check signature, version and (when given) that it belongs to this device."""
    try:
        body_b64, sig_b64 = licence.strip().split(".")
        body, sig = _b64d(body_b64), _b64d(sig_b64)
    except Exception:
        raise LicenceError("This is not a licence")
    try:
        Ed25519PublicKey.from_public_bytes(_b64d(public_key)).verify(sig, body)
    except InvalidSignature:
        raise LicenceError("This licence was not issued by Fazilabs")
    p = json.loads(body)
    if p.get("v") != VERSION:
        raise LicenceError("Unsupported licence version")
    if fingerprint is not None and p["fp"] != fingerprint:
        raise LicenceError("This licence is for a different computer")
    if platform is not None and p["platform"] != platform:
        raise LicenceError("This licence is for a different kind of device")
    return Licence(
        id=p["id"], business=p["business"], fingerprint=p["fp"], platform=p["platform"],
        issued=date.fromisoformat(p["issued"]), updates_until=date.fromisoformat(p["updates_until"]),
    )


def update_allowed(lic: Licence, release_date: date) -> bool:
    """One-time price = this version + updates released up to `updates_until`."""
    return release_date <= lic.updates_until
