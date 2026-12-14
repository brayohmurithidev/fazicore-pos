"""remember what each sold item cost, so profit can be worked out

Revision ID: n0o1p2q3r4s5
Revises: m9n0o1p2q3r4
Create Date: 2026-12-14 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "n0o1p2q3r4s5"
down_revision: str | None = "m9n0o1p2q3r4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Cost of ONE ordered unit when the sale was made (product cost x unit factor). Null = cost unknown.
    # Older sales stay null: a cost entered today says nothing about what was paid back then.
    op.add_column("order_items", sa.Column("unit_cost", sa.Numeric(12, 4), nullable=True))


def downgrade() -> None:
    op.drop_column("order_items", "unit_cost")
