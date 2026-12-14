"""orgtype enum: electronics

Revision ID: r4s5t6u7v8w9
Revises: q3r4s5t6u7v8
Create Date: 2026-12-15 00:00:00.000000

"""
from collections.abc import Sequence

from alembic import op

revision: str = "r4s5t6u7v8w9"
down_revision: str | None = "q3r4s5t6u7v8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE orgtype ADD VALUE IF NOT EXISTS 'ELECTRONICS'")


def downgrade() -> None:
    # Postgres cannot drop enum values; harmless to leave it.
    pass
