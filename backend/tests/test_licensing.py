from datetime import date

import pytest

from app.licensing import (
    LicenceError, generate_keypair, issue, make_request_code, read_request_code, update_allowed, verify,
)
from app.scripts.licence import _add_months, main

PRIV, PUB = generate_keypair()


def _lic(**kw):
    base = dict(business="Mama Njeri Shop", fingerprint="fp-abc", platform="windows",
                updates_until=date(2027, 12, 1), licence_id="FZ-0001", issued_at=date(2026, 12, 1))
    base.update(kw)
    return issue(PRIV, **base)


def test_round_trip():
    lic = verify(PUB, _lic(), fingerprint="fp-abc", platform="windows")
    assert lic.business == "Mama Njeri Shop" and lic.updates_until == date(2027, 12, 1)


def test_wrong_computer_is_refused():
    with pytest.raises(LicenceError, match="different computer"):
        verify(PUB, _lic(), fingerprint="fp-other")


def test_wrong_platform_is_refused():
    with pytest.raises(LicenceError, match="different kind"):
        verify(PUB, _lic(), platform="android")


def test_edited_licence_is_refused():
    body, sig = _lic().split(".")
    flipped = ("A" if body[5] != "A" else "B")
    with pytest.raises(LicenceError):
        verify(PUB, body[:5] + flipped + body[6:] + "." + sig)


def test_other_issuers_key_is_refused():
    _, other_pub = generate_keypair()
    with pytest.raises(LicenceError, match="not issued"):
        verify(other_pub, _lic())


def test_garbage_is_refused():
    with pytest.raises(LicenceError):
        verify(PUB, "hello")


def test_request_code_round_trip_and_validation():
    code = make_request_code("fp-abc", "android", "1.4.0")
    assert read_request_code(code)["fp"] == "fp-abc"
    with pytest.raises(Exception):
        read_request_code(make_request_code("fp", "linux"))


def test_updates_window():
    lic = verify(PUB, _lic())
    assert update_allowed(lic, date(2027, 12, 1)) and not update_allowed(lic, date(2027, 12, 2))


def test_add_months_clamps_day():
    assert _add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert _add_months(date(2026, 12, 15), 12) == date(2027, 12, 15)


def test_cli_issue_and_verify(tmp_path, capsys):
    key = tmp_path / "k.txt"
    key.write_text(PRIV)
    req = make_request_code("fp-abc", "windows")
    assert main(["issue", "--key-file", str(key), "--business", "Shop", "--request", req, "--id", "FZ-9"]) == 0
    code = capsys.readouterr().out.strip()
    assert main(["verify", "--public", PUB, "--licence", code]) == 0
    assert main(["verify", "--public", PUB, "--licence", code + "x"]) == 1


FP = "a1b2c3d4e5f60718293a"  # the 20-character fingerprint the apps produce


def test_short_request_code_is_readable_and_round_trips():
    code = make_request_code(FP, "windows")
    assert code.startswith("FZW-") and len(code) == 4 + 16 + 3 and code == code.upper()
    assert read_request_code(code)["fp"] == FP
    # typed sloppily: lowercase, spaces instead of dashes, O for 0
    sloppy = code.lower().replace("-", " ").replace("0", "o")
    assert read_request_code(sloppy)["fp"] == FP
    assert read_request_code(make_request_code(FP, "android"))["platform"] == "android"


def test_compact_licence_round_trip_and_checks():
    text = _lic(fingerprint=FP, business="Mama Njeri Shop")
    assert text.startswith("FZ-") and text == text.upper() and "." not in text
    lic = verify(PUB, text, fingerprint=FP, platform="windows")
    assert (lic.business, lic.id, lic.updates_until, lic.issued) == ("Mama Njeri Shop", "FZ-0001", date(2027, 12, 1), date(2026, 12, 1))
    # reading it back from a WhatsApp message: lowercase, line breaks, extra spaces
    messy = " " + text.lower().replace("-", "\n") + " "
    assert verify(PUB, messy, fingerprint=FP).business == "Mama Njeri Shop"
    with pytest.raises(LicenceError, match="different computer"):
        verify(PUB, text, fingerprint="0" * 20)
    with pytest.raises(LicenceError):
        verify(PUB, text[:20] + ("2" if text[20] != "2" else "3") + text[21:])
    with pytest.raises(LicenceError, match="not issued"):
        verify(generate_keypair()[1], text)


def test_compact_licence_keeps_non_english_business_names():
    lic = verify(PUB, _lic(fingerprint=FP, business="Café Ya Wanjiku"))
    assert lic.business == "Café Ya Wanjiku"


def test_cli_issue_accepts_the_short_request_code(tmp_path, capsys):
    key = tmp_path / "k.txt"
    key.write_text(PRIV)
    assert main(["issue", "--key-file", str(key), "--business", "Shop", "--request", make_request_code(FP, "windows"), "--id", "L1"]) == 0
    out = capsys.readouterr().out.strip()
    assert verify(PUB, out, fingerprint=FP).business == "Shop"


def test_offline_pin_reset_code_roundtrip():
    from app.licensing import generate_keypair, make_reset_code, verify_reset_code, b32e
    priv, pub = generate_keypair()
    raw = bytes(range(18))
    request = "FZR-" + b32e(raw)
    code = make_reset_code(priv, request)
    assert verify_reset_code(pub, request, code)
    # a different request (other user or other one-time number) does not accept it
    other = "FZR-" + b32e(bytes(range(1, 19)))
    assert not verify_reset_code(pub, other, code)
    # a different key does not either
    _, pub2 = generate_keypair()
    assert not verify_reset_code(pub2, request, code)
