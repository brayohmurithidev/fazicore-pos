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
