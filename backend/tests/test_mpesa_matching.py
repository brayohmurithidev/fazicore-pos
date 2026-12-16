"""Day-end M-Pesa check: money received vs sales recorded."""
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace

from app.api.v1.mpesa import reconciliation
from app.models.mpesa import MpesaTransaction, MpesaTransactionStatus, MpesaTransactionType
from app.models.user import UserRole

from app.schemas.order import OrderCreate, OrderItemCreate

from tests.test_order_offline import _create, _order, session, shop  # noqa: F401


def _mpesa_order(shop, ref):
    return OrderCreate(
        payment_method="mpesa", amount_paid=200, mpesa_ref=ref, mpesa_amount=200,
        items=[OrderItemCreate(product_id=shop.product.id, product_name=shop.product.name, quantity=1, unit_price=200)],
    )


def _tx(shop, receipt, amount, order_id=None):
    return MpesaTransaction(
        org_id=shop.org.id, order_id=order_id, transaction_type=MpesaTransactionType.C2B,
        status=MpesaTransactionStatus.COMPLETED, amount=amount, mpesa_receipt_number=receipt, phone="254700000001",
    )


async def _recon(session, shop):
    admin = SimpleNamespace(role=UserRole.ADMIN, org_id=shop.org.id, branch_id=None)
    d = date.today()
    return await reconciliation(
        user=admin, session=session, date_from=d - timedelta(days=1), date_to=d + timedelta(days=1), tz_offset=0,
    )


async def test_matched_by_receipt_and_by_attachment(session, shop):
    a = await _create(session, shop, _mpesa_order(shop, "QWE1"))
    b = await _create(session, shop, _mpesa_order(shop, "manual"))
    session.add_all([_tx(shop, "QWE1", 200), _tx(shop, "ZZZ9", 200, order_id=b.id)])
    await session.commit()
    r = await _recon(session, shop)
    assert r.received_total == 400 and r.recorded_total == 400
    assert r.unmatched_payments == [] and r.unverified_sales == []


async def test_flags_payment_with_no_sale_and_sale_with_no_payment(session, shop):
    await _create(session, shop, _mpesa_order(shop, "FAKE1"))
    session.add(_tx(shop, "LOST7", 500))
    await session.commit()
    r = await _recon(session, shop)
    assert [p.receipt for p in r.unmatched_payments] == ["LOST7"] and r.unmatched_total == 500
    assert [s.mpesa_ref for s in r.unverified_sales] == ["FAKE1"] and r.unverified_total == 200


async def test_cash_sales_and_voided_sales_are_ignored(session, shop):
    await _create(session, shop, _order(shop, qty=1, cash_amount=200))
    await session.commit()
    r = await _recon(session, shop)
    assert r.recorded_count == 0 and r.unverified_sales == []
