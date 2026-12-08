"""catalog_changes: also log customer changes

Revision ID: a7b8c9d0e1f3
Revises: d0e1f2a3b4c5
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a7b8c9d0e1f3"
down_revision: str | None = "d0e1f2a3b4c5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("catalog_changes", sa.Column("customer_id", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("catalog_changes", "customer_id")
