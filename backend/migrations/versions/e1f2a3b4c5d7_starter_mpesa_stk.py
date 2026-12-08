"""add M-Pesa STK push to the starter plan

Trial shops run on starter, so STK must be there or they lose it at the paywall.
Only fills the flag when absent; an admin who set it explicitly keeps their value.

Revision ID: e1f2a3b4c5d7
Revises: d0e1f2a3b5c6
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e1f2a3b4c5d7"
down_revision: str | None = "d0e1f2a3b5c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

plans = sa.table("subscription_plans", sa.column("id", sa.Integer),
                 sa.column("slug", sa.String), sa.column("features", sa.JSON))


def upgrade() -> None:
    bind = op.get_bind()
    row = bind.execute(sa.select(plans.c.id, plans.c.features).where(plans.c.slug == "starter")).first()
    if row is None:
        return
    features = dict(row.features or {})
    if "mpesa_stk" not in features:
        features["mpesa_stk"] = True
        bind.execute(sa.update(plans).where(plans.c.id == row.id).values(features=features))


def downgrade() -> None:
    pass  # seed data; nothing safe to undo
