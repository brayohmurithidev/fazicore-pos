"""customer KRA PIN on orders and customers (buyer PIN for receipts and eTIMS)

Revision ID: t6u7v8w9x0y1
Revises: s5t6u7v8w9x0
Create Date: 2026-12-17 00:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "t6u7v8w9x0y1"
down_revision: str | None = "s5t6u7v8w9x0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("customer_kra_pin", sa.String(length=11), nullable=True))
    op.add_column("customers", sa.Column("kra_pin", sa.String(length=11), nullable=True))


def downgrade() -> None:
    op.drop_column("customers", "kra_pin")
    op.drop_column("orders", "customer_kra_pin")
