"""catalog_changes: change log for incremental device sync

Revision ID: d0e1f2a3b4c5
Revises: c9d0e1f2a3b4
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d0e1f2a3b4c5"
down_revision: str | None = "c9d0e1f2a3b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "catalog_changes",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("org_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=True),
        sa.Column("op", sa.String(10), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_catalog_changes_org_id_id", "catalog_changes", ["org_id", "id"])
    op.create_index("ix_catalog_changes_org_id", "catalog_changes", ["org_id"])
    op.execute("ALTER TABLE catalog_changes ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE catalog_changes FORCE ROW LEVEL SECURITY")
    op.execute(
        """
        CREATE POLICY tenant_isolation ON catalog_changes
            AS PERMISSIVE FOR ALL TO PUBLIC
            USING (app_current_org_id() IS NULL OR org_id = app_current_org_id())
        """
    )


def downgrade() -> None:
    op.drop_table("catalog_changes")
