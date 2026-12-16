from types import SimpleNamespace as NS

from app.models.order import PaymentMethod
from app.services.etims import _build_payload


def _item(pid, total):
    return NS(product_id=pid, product_sku=None, product_name="x", unit_name=None,
              quantity=1, unit_price=total, total=total, discount_amount=0)


def test_vat_class_follows_product_rate():
    order = NS(items=[_item(1, 116), _item(2, 100), _item(3, 108), _item(None, 116)],
               order_number="O1", payment_method=PaymentMethod.CASH, notes=None,
               cashier_id=1, cashier_name="C", total=440)
    cfg = NS(kra_pin="P051234567A", bhf_id="00")
    p = _build_payload(order, cfg, 1, "Shop", {1: 0.16, 2: 0.0, 3: 0.08})
    cats = [i["vatCatCd"] for i in p["itemList"]]
    assert cats == ["B", "A", "C", "B"]
    assert p["taxblAmtA"] == 100.0 and p["taxAmtB"] == 32.0
