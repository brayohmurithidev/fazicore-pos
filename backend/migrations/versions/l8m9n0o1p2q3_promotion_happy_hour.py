"""promotions.start_time / end_time: happy hour windows

Revision ID: l8m9n0o1p2q3
Revises: k7l8m9n0o1p2
Create Date: 2026-12-13 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "l8m9n0o1p2q3"
down_revision: str | None = "k7l8m9n0o1p2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("promotions", sa.Column("start_time", sa.String(5), nullable=True))
    op.add_column("promotions", sa.Column("end_time", sa.String(5), nullable=True))


def downgrade() -> None:
    op.drop_column("promotions", "end_time")
    op.drop_column("promotions", "start_time")
