"""when each business last signed in and last synced

Revision ID: q3r4s5t6u7v8
Revises: p2q3r4s5t6u7
Create Date: 2026-12-15 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "q3r4s5t6u7v8"
down_revision: str | None = "p2q3r4s5t6u7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("last_login_at", sa.DateTime(timezone=True)))
    op.add_column("organizations", sa.Column("last_login_name", sa.String(100)))
    op.add_column("organizations", sa.Column("last_login_source", sa.String(20)))
    op.add_column("organizations", sa.Column("last_sync_at", sa.DateTime(timezone=True)))
    op.add_column("organizations", sa.Column("last_sync_source", sa.String(20)))


def downgrade() -> None:
    for c in ("last_sync_source", "last_sync_at", "last_login_source", "last_login_name", "last_login_at"):
        op.drop_column("organizations", c)
