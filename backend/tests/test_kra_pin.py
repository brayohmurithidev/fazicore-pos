import pytest

from app.schemas.customer import CustomerCreate
from app.schemas.kra_pin import clean_kra_pin
from app.schemas.order import OrderCreate


def test_pin_is_normalised_and_empty_means_none():
    assert clean_kra_pin(" a123456789z ") == "A123456789Z"
    assert clean_kra_pin("P000111222Q") == "P000111222Q"
    assert clean_kra_pin("") is None and clean_kra_pin(None) is None


@pytest.mark.parametrize("bad", ["123456789", "B123456789Z", "A12345678Z", "A1234567890Z", "A123456789"])
def test_bad_pins_are_rejected(bad):
    with pytest.raises(ValueError):
        clean_kra_pin(bad)


def test_schemas_validate_the_pin():
    assert CustomerCreate(name="x", kra_pin="a123456789z").kra_pin == "A123456789Z"
    o = OrderCreate(payment_method="cash", items=[], amount_paid=0, customer_kra_pin="p000111222q")
    assert o.customer_kra_pin == "P000111222Q"
    with pytest.raises(ValueError):
        OrderCreate(payment_method="cash", items=[], amount_paid=0, customer_kra_pin="nonsense")
