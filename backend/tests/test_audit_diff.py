from types import SimpleNamespace

from app.core.audit import diff


def test_diff_records_old_and_new_and_skips_secrets():
    user = SimpleNamespace(name="Jo", role=SimpleNamespace(value="cashier"), is_active=True)
    out = diff(user, {"name": "Joe", "role": SimpleNamespace(value="manager"), "is_active": True, "pin": "1234"})
    assert out == {"name": ["Jo", "Joe"], "role": ["cashier", "manager"]}
    assert "pin" not in out
