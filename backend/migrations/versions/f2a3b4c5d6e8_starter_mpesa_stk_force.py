"""force M-Pesa STK on for the starter plan

e1f2a3b4c5d7 only filled the flag when the key was absent. Prod already had
`mpesa_stk: false` stored on starter (the admin plan editor writes every flag),
so it was skipped. STK on starter is a product decision, so set it explicitly.

Revision ID: f2a3b4c5d6e8
Revises: e1f2a3b4c5d7
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f2a3b4c5d6e8"
down_revision: str | None = "e1f2a3b4c5d7"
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
    if features.get("mpesa_stk") is not True:
        features["mpesa_stk"] = True
        bind.execute(sa.update(plans).where(plans.c.id == row.id).values(features=features))


def downgrade() -> None:
    pass  # seed data; nothing safe to undo
