"""Every API model that carries a quantity must accept and return fractions.

A stock value of 2.5 kg used to be impossible; one endpoint still typed as int
would then fail with a 500 the first time a shop sold by weight, so this walks
the response and request models that carry quantities.
"""
from datetime import date, datetime, timezone

from app.api.v1.analytics import ProductPerformance
from app.api.v1.inventory import InventoryTransactionOut, ManualAdjustRequest
from app.api.v1.org import NotificationItem
from app.schemas.product import ProductCreate


def test_manual_adjust_accepts_fractions():
    assert ManualAdjustRequest(product_id=1, qty_change=-2.5).qty_change == -2.5


def test_transaction_history_returns_fractions_and_whole_numbers():
    row = InventoryTransactionOut(
        id=1, inventory_id=1, type="adjustment",
        quantity_change=2.5, quantity_before=10, quantity_after=12.5,
        notes=None, performed_by=None, created_at=datetime.now(timezone.utc),
    ).model_dump(mode="json")
    assert row["quantity_change"] == 2.5
    assert row["quantity_after"] == 12.5
    assert row["quantity_before"] == 10 and isinstance(row["quantity_before"], int)


def test_initial_stock_accepts_fractions():
    assert ProductCreate(name="Rice", price=100, initial_stock=12.5).initial_stock == 12.5


def test_reports_carry_fractional_quantities():
    perf = ProductPerformance(
        product_id=1, product_name="Rice", sku=None, qty_sold=7.25, revenue=1, cost=1, profit=0, profit_margin=0
    ).model_dump(mode="json")
    assert perf["qty_sold"] == 7.25
    note = NotificationItem(
        type="low_stock", product_id=1, product_name="Rice", current_stock=0.5, min_stock=2
    ).model_dump(mode="json")
    assert note["current_stock"] == 0.5


def test_expense_from_till_defaults_off_and_round_trips():
    from datetime import date

    from app.api.v1.expenditures import ExpenditureCreate, ExpenditureUpdate

    plain = ExpenditureCreate(category="rent", amount=500, date=date(2026, 12, 1))
    assert plain.from_till is False
    paid = ExpenditureCreate(category="fuel", amount=100, date=date(2026, 12, 1), from_till=True)
    assert paid.model_dump()["from_till"] is True
    assert ExpenditureUpdate().from_till is None
