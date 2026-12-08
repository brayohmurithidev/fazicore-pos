"""widen orgtype enum: grocery, shop, retail, wholesale, boutique

Revision ID: b8c9d0e1f2a4
Revises: a7b8c9d0e1f3
Create Date: 2026-12-08 00:00:00.000000

"""
from collections.abc import Sequence

from alembic import op

revision: str = "b8c9d0e1f2a4"
down_revision: str | None = "a7b8c9d0e1f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The enum stores member NAMES (uppercase), as created in the initial migration.
_NEW = ("GROCERY", "SHOP", "RETAIL", "WHOLESALE", "BOUTIQUE")


def upgrade() -> None:
    with op.get_context().autocommit_block():
        for v in _NEW:
            op.execute(f"ALTER TYPE orgtype ADD VALUE IF NOT EXISTS '{v}'")


def downgrade() -> None:
    # Postgres cannot drop enum values; harmless to leave them.
    pass
