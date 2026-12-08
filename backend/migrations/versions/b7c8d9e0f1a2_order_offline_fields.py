"""order offline fields: receipt_ref, device_id, client_created_at, is_offline, stock_mismatch

Sales rung up on a device while offline are already handed to the customer by
the time they sync, so the server must record them as facts. These columns let
the server keep the till-side receipt number, remember which device and moment
the sale really happened, and flag sales that synced into a stock shortfall.

Revision ID: b7c8d9e0f1a2
Revises: f37ab18afe76
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b7c8d9e0f1a2"
down_revision: str | None = "f37ab18afe76"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("receipt_ref", sa.String(length=40), nullable=True))
    op.add_column("orders", sa.Column("device_id", sa.String(length=64), nullable=True))
    op.add_column("orders", sa.Column("client_created_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("orders", sa.Column("is_offline", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("orders", sa.Column("stock_mismatch", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.create_index("ix_orders_receipt_ref", "orders", ["receipt_ref"])
    op.create_index("ix_orders_stock_mismatch", "orders", ["stock_mismatch"])


def downgrade() -> None:
    op.drop_index("ix_orders_stock_mismatch", table_name="orders")
    op.drop_index("ix_orders_receipt_ref", table_name="orders")
    op.drop_column("orders", "stock_mismatch")
    op.drop_column("orders", "is_offline")
    op.drop_column("orders", "client_created_at")
    op.drop_column("orders", "device_id")
    op.drop_column("orders", "receipt_ref")
