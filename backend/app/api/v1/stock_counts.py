"""Stock take: start a count, enter what is on the shelf, review, then correct stock."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.database import get_session
from app.core.branch_scope import scoped_branch
from app.core.deps import get_current_active_user
from app.models.audit_log import AuditLog
from app.models.branch import Branch
from app.models.inventory import Inventory, TransactionType
from app.models.product import Product
from app.models.stock_count import StockCount, StockCountLine
from app.models.user import User, UserRole
from app.schemas.qty import Qty
from app.services.inventory import InventoryService

router = APIRouter(prefix="/stock-counts", tags=["stock-counts"])

_ALLOWED = (UserRole.ADMIN, UserRole.MANAGER, UserRole.STOCK)


def _require_stock_role(user: User) -> None:
    if user.role not in _ALLOWED:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only stock staff, managers and admins can do a stock take")


class CountLineOut(BaseModel):
    id: int
    product_id: int
    product_name: str
    sku: str | None = None
    barcode: str | None = None
    unit: str | None = None
    expected_qty: Qty
    counted_qty: Qty | None = None
    applied_change: Qty | None = None

    model_config = {"from_attributes": True}


class CountOut(BaseModel):
    id: int
    branch_id: int | None
    name: str | None
    status: str
    created_by_name: str | None
    created_at: datetime
    completed_at: datetime | None
    lines_total: int
    lines_counted: int
    lines: list[CountLineOut] | None = None


class CountCreate(BaseModel):
    branch_id: int | None = None
    name: str | None = None


class LineUpdate(BaseModel):
    line_id: int
    counted_qty: Qty | None = None  # null clears the entry


class LinesUpdate(BaseModel):
    lines: list[LineUpdate]


def _out(c: StockCount, with_lines: bool) -> CountOut:
    return CountOut(
        id=c.id, branch_id=c.branch_id, name=c.name, status=c.status,
        created_by_name=c.created_by_name, created_at=c.created_at, completed_at=c.completed_at,
        lines_total=len(c.lines), lines_counted=sum(1 for l in c.lines if l.counted_qty is not None),
        lines=[CountLineOut.model_validate(l) for l in c.lines] if with_lines else None,
    )


async def _load(session: AsyncSession, count_id: int, user: User) -> StockCount:
    c = (await session.execute(
        select(StockCount).options(selectinload(StockCount.lines)).where(StockCount.id == count_id)
    )).scalar_one_or_none()
    if c is None or c.org_id != user.org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Stock take not found")
    return c


@router.post("/", response_model=CountOut, status_code=status.HTTP_201_CREATED)
async def start_count(
    body: CountCreate,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CountOut:
    _require_stock_role(current_user)
    branch_id = scoped_branch(current_user, body.branch_id)
    if branch_id is None:
        # same anchoring rule as manual stock adjustments
        branch_id = await session.scalar(
            select(Branch.id).where(Branch.org_id == current_user.org_id, Branch.is_active == True)  # noqa: E712
            .order_by(Branch.id.asc()).limit(1)
        )

    existing = await session.scalar(
        select(StockCount.id).where(
            StockCount.org_id == current_user.org_id, StockCount.branch_id == branch_id, StockCount.status == "open"
        ).limit(1)
    )
    if existing:
        raise HTTPException(status_code=400, detail="A stock take is already in progress here. Finish or cancel it first.")

    # Products that hold stock themselves (a variant parent only groups its variants)
    parents = select(Product.parent_product_id).where(Product.parent_product_id.is_not(None))
    products = (await session.execute(
        select(Product).where(
            Product.org_id == current_user.org_id,
            Product.is_active == True,  # noqa: E712
            Product.track_inventory == True,  # noqa: E712
            Product.id.not_in(parents),
        ).order_by(Product.name)
    )).scalars().all()
    stock = {
        i.product_id: float(i.quantity)
        for i in (await session.execute(
            select(Inventory).where(Inventory.product_id.in_([p.id for p in products]), Inventory.branch_id == branch_id)
        )).scalars().all()
    } if products else {}

    count = StockCount(
        org_id=current_user.org_id, branch_id=branch_id, name=body.name,
        created_by=current_user.id, created_by_name=current_user.name,
    )
    for p in products:
        count.lines.append(StockCountLine(
            product_id=p.id, product_name=p.name, sku=p.sku, barcode=p.barcode, unit=p.unit,
            expected_qty=stock.get(p.id, 0),
        ))
    session.add(count)
    await session.commit()
    return _out(await _load(session, count.id, current_user), with_lines=True)


@router.get("/", response_model=list[CountOut])
async def list_counts(
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[CountOut]:
    _require_stock_role(current_user)
    rows = (await session.execute(
        select(StockCount).options(selectinload(StockCount.lines))
        .where(StockCount.org_id == current_user.org_id).order_by(StockCount.id.desc()).limit(30)
    )).scalars().all()
    return [_out(c, with_lines=False) for c in rows]


@router.get("/{count_id}", response_model=CountOut)
async def get_count(
    count_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CountOut:
    _require_stock_role(current_user)
    return _out(await _load(session, count_id, current_user), with_lines=True)


@router.put("/{count_id}/lines", response_model=CountOut)
async def save_counts(
    count_id: int,
    body: LinesUpdate,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CountOut:
    _require_stock_role(current_user)
    c = await _load(session, count_id, current_user)
    if c.status != "open":
        raise HTTPException(status_code=400, detail="This stock take is already closed")
    by_id = {l.id: l for l in c.lines}
    for u in body.lines:
        line = by_id.get(u.line_id)
        if line is None:
            raise HTTPException(status_code=400, detail="Line is not part of this stock take")
        if u.counted_qty is not None and u.counted_qty < 0:
            raise HTTPException(status_code=400, detail="A count cannot be negative")
        line.counted_qty = u.counted_qty
    await session.commit()
    return _out(c, with_lines=False)


@router.post("/{count_id}/complete", response_model=CountOut)
async def complete_count(
    count_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CountOut:
    """Correct stock for every product that was counted. Uncounted products are left alone."""
    _require_stock_role(current_user)
    c = await _load(session, count_id, current_user)
    if c.status != "open":
        raise HTTPException(status_code=400, detail="This stock take is already closed")

    await _apply_count(session, c, current_user)
    await session.commit()
    return _out(c, with_lines=True)


async def _apply_count(session: AsyncSession, c: StockCount, user: User) -> None:
    """Correct stock for every counted line, mark the count completed and log it (no commit)."""
    svc = InventoryService(session)
    changes = []
    for line in c.lines:
        if line.counted_qty is None:
            continue
        delta = round(float(line.counted_qty) - float(line.expected_qty), 3)
        if delta == 0:
            line.applied_change = 0
            continue
        if delta < 0:
            # sales since the count began may have used some of it already: never go below zero
            inv = (await session.execute(
                select(Inventory).where(Inventory.product_id == line.product_id, Inventory.branch_id == c.branch_id)
            )).scalar_one_or_none()
            delta = max(delta, -(inv.available_quantity if inv else 0))
        if delta == 0:
            line.applied_change = 0
            continue
        await svc.adjust(
            product_id=line.product_id, branch_id=c.branch_id, qty_change=delta,
            type=TransactionType.ADJUSTMENT, performed_by=user.id,
            notes=f"Stock take #{c.id}",
        )
        line.applied_change = delta
        changes.append({"name": line.product_name, "change": delta})

    c.status = "completed"
    c.completed_at = datetime.now(timezone.utc)
    session.add(AuditLog(
        org_id=c.org_id, user_id=user.id, user_name=user.name,
        action="stock.counted", entity_type="stock_count", entity_id=c.id, entity_name=c.name or f"Stock take #{c.id}",
        details={"products_changed": len(changes), "changes": changes[:50]},
    ))


async def apply_offline_count(payload: dict, session: AsyncSession, user: User) -> None:
    """A whole stock take done on a device with no connection, sent as one operation.

    payload: {branch_id?, name?, lines: [{product_id, expected_qty, counted_qty}]}. The device's
    own stock numbers play the part of the snapshot, so the correction is counted - expected.
    """
    _require_stock_role(user)
    branch_id = scoped_branch(user, payload.get("branch_id"))
    if branch_id is None:
        branch_id = await session.scalar(
            select(Branch.id).where(Branch.org_id == user.org_id, Branch.is_active == True)  # noqa: E712
            .order_by(Branch.id.asc()).limit(1)
        )
    raw = payload.get("lines") or []
    ids = [int(l["product_id"]) for l in raw]
    products = {
        p.id: p for p in (await session.execute(
            select(Product).where(Product.org_id == user.org_id, Product.id.in_(ids))
        )).scalars().all()
    } if ids else {}
    count = StockCount(
        org_id=user.org_id, branch_id=branch_id, name=payload.get("name") or "Offline stock take",
        created_by=user.id, created_by_name=user.name,
    )
    for l in raw:
        p = products.get(int(l["product_id"]))
        if p is None or l.get("counted_qty") is None:
            continue
        if float(l["counted_qty"]) < 0:
            raise HTTPException(status_code=422, detail="A counted quantity is negative")
        count.lines.append(StockCountLine(
            product_id=p.id, product_name=p.name, sku=p.sku, barcode=p.barcode, unit=p.unit,
            expected_qty=float(l.get("expected_qty") or 0), counted_qty=float(l["counted_qty"]),
        ))
    if not count.lines:
        raise HTTPException(status_code=422, detail="Nothing was counted")
    session.add(count)
    await session.flush()
    await _apply_count(session, count, user)


@router.post("/{count_id}/cancel", response_model=CountOut)
async def cancel_count(
    count_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> CountOut:
    _require_stock_role(current_user)
    c = await _load(session, count_id, current_user)
    if c.status != "open":
        raise HTTPException(status_code=400, detail="This stock take is already closed")
    c.status = "cancelled"
    await session.commit()
    return _out(c, with_lines=False)
