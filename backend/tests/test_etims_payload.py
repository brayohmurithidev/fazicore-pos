from types import SimpleNamespace as NS

from app.models.order import PaymentMethod
from app.services.etims import _build_payload


def _item(pid, total):
    return NS(product_id=pid, product_sku=None, product_name="x", unit_name=None,
              quantity=1, unit_price=total, total=total, discount_amount=0)


def test_vat_class_follows_product_rate():
    order = NS(items=[_item(1, 116), _item(2, 100), _item(3, 108), _item(None, 116)],
               order_number="O1", payment_method=PaymentMethod.CASH, notes=None,
               cashier_id=1, cashier_name="C", total=440,
               customer_kra_pin=None, credit_customer_name=None)
    cfg = NS(kra_pin="P051234567A", bhf_id="00")
    p = _build_payload(order, cfg, 1, "Shop", {1: 0.16, 2: 0.0, 3: 0.08})
    cats = [i["vatCatCd"] for i in p["itemList"]]
    assert cats == ["B", "A", "C", "B"]
    assert p["taxblAmtA"] == 100.0 and p["taxAmtB"] == 32.0


def test_buyer_pin_goes_to_etims():
    order = NS(items=[_item(1, 116)], order_number="O2", payment_method=PaymentMethod.CASH, notes=None,
               cashier_id=1, cashier_name="C", total=116,
               customer_kra_pin="A123456789Z", credit_customer_name="Acme Ltd")
    p = _build_payload(order, NS(kra_pin="P051234567A", bhf_id="00"), 1, "Shop", {1: 0.16})
    assert p["custTin"] == "A123456789Z" and p["custNm"] == "Acme Ltd"
    assert p["receipt"]["custTin"] == "A123456789Z"
