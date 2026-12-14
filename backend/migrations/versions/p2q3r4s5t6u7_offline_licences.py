"""record of offline licences sold

Revision ID: p2q3r4s5t6u7
Revises: o1p2q3r4s5t6
Create Date: 2026-12-15 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "p2q3r4s5t6u7"
down_revision: str | None = "o1p2q3r4s5t6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "offline_licences",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("licence_id", sa.String(100), nullable=False),
        sa.Column("business", sa.String(200), nullable=False),
        sa.Column("contact_name", sa.String(200)),
        sa.Column("contact_phone", sa.String(50)),
        sa.Column("platform", sa.String(20), nullable=False, server_default="windows"),
        sa.Column("fingerprint", sa.String(200)),
        sa.Column("request_code", sa.Text()),
        sa.Column("licence", sa.Text(), nullable=False),
        sa.Column("price", sa.Numeric(12, 2)),
        sa.Column("issued_on", sa.Date()),
        sa.Column("updates_until", sa.Date()),
        sa.Column("status", sa.String(20), nullable=False, server_default="active"),
        sa.Column("notes", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_offline_licences_id", "offline_licences", ["id"])
    op.create_index("ix_offline_licences_licence_id", "offline_licences", ["licence_id"])


def downgrade() -> None:
    op.drop_table("offline_licences")
