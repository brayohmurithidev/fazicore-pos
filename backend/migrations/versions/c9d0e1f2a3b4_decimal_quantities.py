"""decimal quantities: stock and sale quantities become NUMERIC(12,3)

Groceries and wholesalers sell by the kilo, litre or metre, so quantities need
fractions. Existing whole-number data is preserved exactly, and the API keeps
returning whole numbers as integers so older clients keep working.

Revision ID: c9d0e1f2a3b4
Revises: b7c8d9e0f1a2
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c9d0e1f2a3b4"
down_revision: str | None = "b7c8d9e0f1a2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = [
    ("inventory", "quantity"),
    ("inventory", "reserved_quantity"),
    ("inventory", "low_stock_threshold"),
    ("inventory_transactions", "quantity_change"),
    ("inventory_transactions", "quantity_before"),
    ("inventory_transactions", "quantity_after"),
    ("inventory_batches", "quantity_received"),
    ("inventory_batches", "quantity_remaining"),
    ("order_items", "quantity"),
    ("stock_transfers", "quantity"),
    ("products", "min_stock"),
    ("purchase_order_items", "quantity"),
]


def upgrade() -> None:
    for table, column in COLUMNS:
        op.alter_column(
            table,
            column,
            existing_type=sa.Integer(),
            type_=sa.Numeric(12, 3),
            postgresql_using=f"{column}::numeric(12,3)",
        )


def downgrade() -> None:
    # Fractions are rounded to whole units on the way back.
    for table, column in COLUMNS:
        op.alter_column(
            table,
            column,
            existing_type=sa.Numeric(12, 3),
            type_=sa.Integer(),
            postgresql_using=f"round({column})::integer",
        )
