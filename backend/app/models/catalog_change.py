"""Change log that lets devices sync the catalog incrementally.

Every write to a product, its stock rows or its units (or to a customer) appends a row here
(from a session `after_flush` hook, so no endpoint can forget to). A device
remembers the highest `id` it has seen and asks for everything after it.
Stock lives in its own table and products are hard-deleted, so `updated_at`
on products alone could never tell a device about either.
"""
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    DateTime,
    Integer,
    String,
    event,
    func,
    insert,
    select,
)
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.core.database import Base
from app.models.customer import Customer
from app.models.inventory import Inventory
from app.models.product import Product, ProductUnit

UPSERT = "upsert"
DELETE = "delete"
# A change too broad to list per product (e.g. all stock moved to a new
# branch): devices that see one must pull the whole catalog again.
RESYNC = "resync"


class CatalogChange(Base):
    __tablename__ = "catalog_changes"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True
    )
    org_id: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    product_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Set for customer changes (product_id is then null). One id sequence
    # serves both; each endpoint reads only its own kind.
    customer_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    op: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


def _changed(session: Session, obj) -> bool:
    return obj in session.new or session.is_modified(obj, include_collections=False)


@event.listens_for(Session, "after_flush")
def _log_catalog_changes(session: Session, _ctx) -> None:
    rows: dict[tuple[int, str], int | None] = {}  # (product_id, op) -> org_id
    customers: dict[tuple[int, str], int | None] = {}  # (customer_id, op) -> org_id
    lookup: set[int] = set()

    for obj in list(session.new) + list(session.dirty):
        if isinstance(obj, Customer) and _changed(session, obj):
            customers[(obj.id, UPSERT)] = obj.org_id
        elif isinstance(obj, Product) and _changed(session, obj):
            rows[(obj.id, UPSERT)] = obj.org_id
        elif isinstance(obj, (Inventory, ProductUnit)) and _changed(session, obj):
            lookup.add(obj.product_id)
    for obj in session.deleted:
        if isinstance(obj, Customer):
            customers[(obj.id, DELETE)] = obj.org_id
        elif isinstance(obj, Product):
            rows[(obj.id, DELETE)] = obj.org_id
        elif isinstance(obj, (Inventory, ProductUnit)):
            lookup.add(obj.product_id)

    if not rows and not lookup and not customers:
        return
    conn = session.connection()
    lookup -= {pid for (pid, _op) in rows}
    if lookup:
        found = conn.execute(
            select(Product.id, Product.org_id).where(Product.id.in_(lookup))
        ).all()
        for pid, org_id in found:
            rows[(pid, UPSERT)] = org_id
    payload = [
        {"org_id": org_id, "product_id": pid, "customer_id": None, "op": op}
        for (pid, op), org_id in rows.items()
        if org_id is not None
    ]
    payload += [
        {"org_id": org_id, "product_id": None, "customer_id": cid, "op": op}
        for (cid, op), org_id in customers.items()
        if org_id is not None
    ]
    if payload:
        conn.execute(insert(CatalogChange.__table__), payload)


async def mark_full_resync(session, org_id: int) -> None:
    """Tell every device in an org to pull the whole catalog on next sync."""
    await session.execute(insert(CatalogChange.__table__).values(org_id=org_id, product_id=None, op=RESYNC))
