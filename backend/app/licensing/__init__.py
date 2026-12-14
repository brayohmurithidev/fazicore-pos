"""Offline licences: a signed claim that this business may run this edition on this device.

A licence is `<payload>.<signature>`, both base64url. The payload is canonical JSON (sorted keys,
no spaces) and the signature is Ed25519 over those exact bytes. The private key never leaves the
issuer (Fazilabs); apps carry only the public key and verify with no internet.
"""
from __future__ import annotations

import base64
import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

VERSION = 1


def _b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# ── Readable codes ────────────────────────────────────────────────────────────
# Uppercase letters and digits only, no I/L/O/U, so a code can be read out or typed. Case,
# dashes and spaces are ignored; O is read as 0 and I/L as 1.
_ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_EPOCH = date(2020, 1, 1)
_HEX = set("0123456789abcdef")


def b32e(data: bytes) -> str:
    bits = "".join(f"{b:08b}" for b in data)
    bits += "0" * (-len(bits) % 5)
    return "".join(_ALPHA[int(bits[i:i + 5], 2)] for i in range(0, len(bits), 5))


def b32d(text: str) -> bytes:
    t = "".join(ch for ch in text.upper() if ch.isalnum()).replace("O", "0").replace("I", "1").replace("L", "1")
    if any(ch not in _ALPHA for ch in t):
        raise ValueError("Not a valid code")
    bits = "".join(f"{_ALPHA.index(ch):05b}" for ch in t)
    return bytes(int(bits[i:i + 8], 2) for i in range(0, len(bits) - len(bits) % 8, 8))


def _group(text: str, n: int) -> str:
    return "-".join(text[i:i + n] for i in range(0, len(text), n))


def _is_short_fp(fp: str) -> bool:
    return len(fp) == 20 and set(fp) <= _HEX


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
    """What the customer's device shows and sends to Fazilabs to get an activation code.

    A device with the usual 20-character fingerprint gets a short code like FZW-7K3M-9QPD-X2HT-84AB
    (W = Windows, A = Android). Anything else falls back to the long original form."""
    if _is_short_fp(fingerprint) and platform in ("windows", "android"):
        return f"FZ{'W' if platform == 'windows' else 'A'}-" + _group(b32e(bytes.fromhex(fingerprint)), 4)
    return _b64e(canonical({"fp": fingerprint, "platform": platform, "app": app_version}))


def read_request_code(code: str) -> dict:
    c = code.strip()
    m = re.match(r"(?i)fz([wa])[\s-]", c)
    if m:
        platform = "windows" if m.group(1).upper() == "W" else "android"
        raw = b32d(c[4:])[:10]
        if len(raw) != 10:
            raise ValueError("Not a valid request code")
        return {"fp": raw.hex(), "platform": platform, "app": ""}
    d = json.loads(_b64d(c))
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
    key = Ed25519PrivateKey.from_private_bytes(_b64d(private_key))
    if _is_short_fp(fingerprint) and platform in ("windows", "android"):
        # Compact form: a small binary record + signature, written in readable letters and digits.
        ident, name = licence_id.encode(), business.encode()
        if len(ident) > 255:
            raise ValueError("Licence id too long")
        issued = (issued_at or datetime.now(timezone.utc).date())
        body = (bytes([2, 1 if platform == "windows" else 2]) + bytes.fromhex(fingerprint)
                + (issued - _EPOCH).days.to_bytes(2, "big") + (updates_until - _EPOCH).days.to_bytes(2, "big")
                + bytes([len(ident)]) + ident + name)
        return "FZ-" + _group(b32e(body + key.sign(body)), 5)
    body = canonical(payload)
    sig = key.sign(body)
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
    text = licence.strip()
    compact = re.match(r"(?i)fz[\s-]", text) is not None
    try:
        if compact:
            raw = b32d(text[3:])
            body, sig = raw[:-64], raw[-64:]
            if len(sig) != 64 or len(body) < 17:
                raise ValueError
        else:
            body_b64, sig_b64 = text.split(".")
            body, sig = _b64d(body_b64), _b64d(sig_b64)
    except Exception:
        raise LicenceError("This is not a licence")
    try:
        Ed25519PublicKey.from_public_bytes(_b64d(public_key)).verify(sig, body)
    except InvalidSignature:
        raise LicenceError("This licence was not issued by Fazilabs")
    if compact:
        n = body[16]
        p = {
            "v": VERSION, "platform": "windows" if body[1] == 1 else "android", "fp": body[2:12].hex(),
            "issued": (_EPOCH + timedelta(days=int.from_bytes(body[12:14], "big"))).isoformat(),
            "updates_until": (_EPOCH + timedelta(days=int.from_bytes(body[14:16], "big"))).isoformat(),
            "id": body[17:17 + n].decode(), "business": body[17 + n:].decode(),
        }
        if body[0] != 2:
            raise LicenceError("Unsupported licence version")
    else:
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


def peek(licence: str) -> Licence:
    """Read a licence's fields WITHOUT checking the signature (the server has no key; the admin who
    pastes it is trusted). Never use this to decide whether a licence is genuine."""
    text = licence.strip()
    try:
        if re.match(r"(?i)fz[\s-]", text):
            raw = b32d(text[3:])
            body = raw[:-64]
            n = body[16]
            return Licence(
                id=body[17:17 + n].decode(), business=body[17 + n:].decode(), fingerprint=body[2:12].hex(),
                platform="windows" if body[1] == 1 else "android",
                issued=_EPOCH + timedelta(days=int.from_bytes(body[12:14], "big")),
                updates_until=_EPOCH + timedelta(days=int.from_bytes(body[14:16], "big")),
            )
        p = json.loads(_b64d(text.split(".")[0]))
        return Licence(id=p["id"], business=p["business"], fingerprint=p["fp"], platform=p["platform"],
                       issued=date.fromisoformat(p["issued"]), updates_until=date.fromisoformat(p["updates_until"]))
    except Exception:
        raise LicenceError("This is not a licence")


def update_allowed(lic: Licence, release_date: date) -> bool:
    """One-time price = this version + updates released up to `updates_until`."""
    return release_date <= lic.updates_until


# ── Offline PIN reset ─────────────────────────────────────────────────────────
# A shop owner who forgot their PIN on the offline edition sees a request code (FZR-...) that holds
# this computer's fingerprint, the user id and a one-time number. Fazilabs checks it is really the
# owner (e.g. WhatsApp), then signs it. The app verifies the signature with the public key only.
_RESET_TAG = b"fazistore-pin-reset-v1"


def read_reset_request(code: str) -> bytes:
    c = code.strip()
    if not re.match(r"(?i)fzr[\s-]", c):
        raise ValueError("Not a PIN reset request")
    raw = b32d(c[4:])[:18]
    if len(raw) != 18:
        raise ValueError("Not a PIN reset request")
    return raw


def make_reset_code(private_key: str, request: str) -> str:
    """Reset code for a request. Only the holder of the private key can make one."""
    raw = read_reset_request(request)
    key = Ed25519PrivateKey.from_private_bytes(_b64d(private_key))
    return _group(b32e(key.sign(_RESET_TAG + raw)), 5)


def verify_reset_code(public_key: str, request: str, code: str) -> bool:
    raw = read_reset_request(request)
    try:
        sig = b32d(code)[:64]
        Ed25519PublicKey.from_public_bytes(_b64d(public_key)).verify(sig, _RESET_TAG + raw)
        return True
    except (InvalidSignature, ValueError):
        return False
