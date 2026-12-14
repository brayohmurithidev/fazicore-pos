from datetime import UTC, datetime, timedelta

from app.services.activity import touch_sync
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.api.v1.products import _enrich
from app.core.database import get_session
from app.core.branch_scope import is_multi_branch, scoped_branch
from app.core.deps import get_current_active_user
from app.models.catalog_change import DELETE, RESYNC, CatalogChange
from app.models.customer import Customer
from app.models.product import Product
from app.models.user import User, UserRole
from app.schemas.customer import CustomerOut
from app.schemas.product import ProductOut

router = APIRouter(prefix="/sync", tags=["sync"])

_RETENTION = timedelta(days=30)


class CatalogChanges(BaseModel):
    # Highest change id covered by this response. Save it and send it back as
    # `since` next time.
    cursor: int
    # True when the device must pull the whole catalog instead: first sync, a
    # cursor older than the retained log, a change too broad to list, or too
    # many changes to return in one go.
    full_resync: bool = False
    products: list[ProductOut] = []
    deleted_product_ids: list[int] = []


@router.get("/catalog-changes", response_model=CatalogChanges)
async def catalog_changes(
    since: int | None = Query(None, ge=0, description="Cursor from the previous response; omit on first sync"),
    branch_id: int | None = Query(None),
    limit: int = Query(500, ge=1, le=2000),
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CatalogChanges:
    org_id = current_user.org_id
    await touch_sync(session, org_id)
    effective_branch = scoped_branch(current_user, branch_id)

    # Read the cursor before anything else so a change that lands while we
    # build the response is picked up next time, never skipped.
    latest = int(await session.scalar(select(func.max(CatalogChange.id)).where(CatalogChange.org_id == org_id, CatalogChange.customer_id.is_(None))) or 0)

    await session.execute(
        delete(CatalogChange).where(
            CatalogChange.org_id == org_id,
            CatalogChange.created_at < datetime.now(UTC) - _RETENTION,
        )
    )
    oldest = await session.scalar(select(func.min(CatalogChange.id)).where(CatalogChange.org_id == org_id, CatalogChange.customer_id.is_(None)))

    # since == 0 means the device saw an empty log, so it cannot have missed
    # anything that was later trimmed; ids are shared across orgs and kinds, so
    # the first real row rarely has id 1.
    if since is None or since > latest or (since > 0 and oldest is not None and since < oldest - 1):
        return CatalogChanges(cursor=latest, full_resync=True)
    if since == latest:
        return CatalogChanges(cursor=latest)

    rows = (
        await session.execute(
            select(CatalogChange.id, CatalogChange.product_id, CatalogChange.op)
            .where(CatalogChange.org_id == org_id, CatalogChange.customer_id.is_(None), CatalogChange.id > since, CatalogChange.id <= latest)
            .order_by(CatalogChange.id)
            .limit(limit + 1)
        )
    ).all()
    if len(rows) > limit or any(op == RESYNC for _id, _pid, op in rows):
        return CatalogChanges(cursor=latest, full_resync=True)

    last_op: dict[int, str] = {}
    for _id, pid, op in rows:
        last_op[pid] = op
    deleted = {pid for pid, op in last_op.items() if op == DELETE}
    wanted = [pid for pid, op in last_op.items() if op != DELETE]

    # A variant's stock lives on the variant, but devices show it through the parent's picker,
    # so a change to a variant must send its parent too or the picker keeps stale stock.
    if wanted:
        parent_ids = set(
            (
                await session.execute(
                    select(Product.parent_product_id).where(
                        Product.org_id == org_id,
                        Product.id.in_(wanted),
                        Product.parent_product_id.is_not(None),
                    )
                )
            ).scalars()
        )
        wanted = list(dict.fromkeys([*wanted, *sorted(parent_ids - set(wanted))]))

    products: list[Product] = []
    if wanted:
        products = list(
            (
                await session.execute(
                    select(Product)
                    .options(
                        selectinload(Product.inventory),
                        joinedload(Product.category),
                        selectinload(Product.units),
                        selectinload(Product.variants).selectinload(Product.inventory),
                    )
                    .where(Product.org_id == org_id, Product.id.in_(wanted))
                )
            )
            .scalars()
            .unique()
        )
    branch_only = effective_branch is not None and await is_multi_branch(session, org_id)

    def _held(p: Product) -> bool:
        # Same rule as the product list: a branch carries only what it holds.
        if not branch_only or not p.track_inventory:
            return True
        return any(i.branch_id == effective_branch for i in p.inventory) or any(
            i.branch_id == effective_branch for v in (p.variants or []) for i in (v.inventory or [])
        )

    products = [p for p in products if _held(p)]
    found = {p.id for p in products if p.is_active}
    # Gone, deactivated or no longer visible: the device should drop it.
    deleted |= set(wanted) - found

    return CatalogChanges(
        cursor=latest,
        products=[_enrich(p, ProductOut.model_validate(p), effective_branch) for p in products if p.is_active],
        deleted_product_ids=sorted(deleted),
    )


class CustomerChanges(BaseModel):
    cursor: int
    full_resync: bool = False
    customers: list[CustomerOut] = []
    deleted_customer_ids: list[int] = []


@router.get("/customer-changes", response_model=CustomerChanges)
async def customer_changes(
    since: int | None = Query(None, ge=0, description="Cursor from the previous response; omit on first sync"),
    limit: int = Query(500, ge=1, le=2000),
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CustomerChanges:
    """Same contract as /catalog-changes, for customers. Customers are
    hard-deleted, so the device is told which ids to drop."""
    org_id = current_user.org_id
    await touch_sync(session, org_id)
    mine = (CatalogChange.org_id == org_id, CatalogChange.customer_id.is_not(None))

    latest = int(await session.scalar(select(func.max(CatalogChange.id)).where(*mine)) or 0)
    oldest = await session.scalar(select(func.min(CatalogChange.id)).where(*mine))

    if since is None or since > latest or (since > 0 and oldest is not None and since < oldest - 1):
        return CustomerChanges(cursor=latest, full_resync=True)
    if since == latest:
        return CustomerChanges(cursor=latest)

    rows = (
        await session.execute(
            select(CatalogChange.id, CatalogChange.customer_id, CatalogChange.op)
            .where(*mine, CatalogChange.id > since, CatalogChange.id <= latest)
            .order_by(CatalogChange.id)
            .limit(limit + 1)
        )
    ).all()
    if len(rows) > limit:
        return CustomerChanges(cursor=latest, full_resync=True)

    last_op: dict[int, str] = {}
    for _id, cid, op in rows:
        last_op[cid] = op
    deleted = {cid for cid, op in last_op.items() if op == DELETE}
    wanted = [cid for cid, op in last_op.items() if op != DELETE]

    found: list[Customer] = []
    if wanted:
        found = list(
            (await session.execute(select(Customer).where(Customer.org_id == org_id, Customer.id.in_(wanted))))
            .scalars()
        )
    active = [c for c in found if c.is_active]
    deleted |= set(wanted) - {c.id for c in active}
    return CustomerChanges(
        cursor=latest,
        customers=[CustomerOut.model_validate(c) for c in active],
        deleted_customer_ids=sorted(deleted),
    )
