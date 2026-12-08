"""seed free + starter plans; rename the legacy full-access `free` plan to `trial`

Idempotent: never overwrites plans an admin already edited.

Revision ID: d0e1f2a3b5c6
Revises: c9d0e1f2a3b5
Create Date: 2026-12-08 00:00:00.000000
"""
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "d0e1f2a3b5c6"
down_revision: str | None = "c9d0e1f2a3b5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

plans = sa.table(
    "subscription_plans",
    sa.column("id", sa.Integer), sa.column("name", sa.String), sa.column("slug", sa.String),
    sa.column("description", sa.Text), sa.column("price_monthly", sa.Numeric),
    sa.column("price_annual", sa.Numeric), sa.column("max_users", sa.Integer),
    sa.column("max_products", sa.Integer), sa.column("max_branches", sa.Integer),
    sa.column("trial_days", sa.Integer), sa.column("features", sa.JSON),
    sa.column("sort_order", sa.Integer), sa.column("is_active", sa.Boolean),
    sa.column("is_recommended", sa.Boolean), sa.column("created_at", sa.DateTime(timezone=True)),
    sa.column("updated_at", sa.DateTime(timezone=True)),
)

FREE_FEATURES = {"mpesa_manual": True, "barcode_mode": True, "thermal_printing": True}
STARTER_FEATURES = {k: True for k in (
    "mpesa_manual", "credit_system", "expenditure_tracking", "supplier_management",
    "barcode_mode", "custom_units", "thermal_printing", "product_images", "attendance_tracking",
)}


def _slug_exists(bind, slug: str) -> bool:
    return bind.execute(sa.select(plans.c.id).where(plans.c.slug == slug)).first() is not None


def upgrade() -> None:
    bind = op.get_bind()
    now = datetime.now(UTC)

    # Legacy `free` = full-access 30-day trial. Free must mean "limited forever".
    legacy = bind.execute(sa.select(plans.c.id, plans.c.max_products).where(plans.c.slug == "free")).first()
    if legacy and legacy.max_products is None and not _slug_exists(bind, "trial"):
        bind.execute(sa.update(plans).where(plans.c.id == legacy.id).values(
            slug="trial", name="Free Trial", description="Full access trial, no card required."))

    common = {"created_at": now, "updated_at": now, "is_active": True, "is_recommended": False}
    if not _slug_exists(bind, "free"):
        bind.execute(sa.insert(plans).values(
            name="Free", slug="free", description="Sell for free: one user, one branch, 100 products.",
            price_monthly=0, price_annual=0, max_users=1, max_products=100, max_branches=1,
            trial_days=0, features=FREE_FEATURES, sort_order=0, **common))
    if not _slug_exists(bind, "starter"):
        bind.execute(sa.insert(plans).values(
            name="Starter", slug="starter", description="Core POS for a single shop.",
            price_monthly=999, price_annual=9990, max_users=3, max_products=1000, max_branches=1,
            trial_days=14, features=STARTER_FEATURES, sort_order=1, **common))
    else:
        bind.execute(sa.update(plans).where(plans.c.slug == "starter", plans.c.trial_days == 0)
                     .values(trial_days=14))


def downgrade() -> None:
    pass  # seed data; nothing safe to undo
