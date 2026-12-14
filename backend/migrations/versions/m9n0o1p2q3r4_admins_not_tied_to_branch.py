"""admins belong to the business, not to a branch

Revision ID: m9n0o1p2q3r4
Revises: l8m9n0o1p2q3
Create Date: 2026-12-14 00:00:00.000000
"""
from collections.abc import Sequence

from alembic import op

revision: str = "m9n0o1p2q3r4"
down_revision: str | None = "l8m9n0o1p2q3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Signup used to pin the owner to the first branch ("Main"), so closing or
    # removing it locked the owner out. Admins see every branch by role anyway.
    op.execute("UPDATE users SET branch_id = NULL WHERE role = 'ADMIN'")


def downgrade() -> None:
    pass
