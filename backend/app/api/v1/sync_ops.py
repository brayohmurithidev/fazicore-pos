"""Receive operations a device recorded while offline (expenses, shifts, stock changes, stock takes).

Each operation carries an `op_id` the device made up, so a retry after a dropped connection is
recognised and skipped instead of being applied twice. Operations reuse the normal endpoint
functions, so every permission and branch rule still applies.
"""
from datetime import datetime

from app.services.activity import touch_sync
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.expenditures import ExpenditureCreate, create_expenditure
from app.api.v1.inventory import ManualAdjustRequest, adjust_inventory
from app.api.v1.stock_counts import apply_offline_count
from app.core.database import get_session
from app.core.deps import get_current_active_user
from app.models.attendance import Attendance
from app.models.sync_op import SyncOp
from app.models.user import User, UserRole
from app.repositories.order import OrderRepository
from app.schemas.order import OrderReturnCreate
from app.services.order import OrderService

router = APIRouter(prefix="/sync", tags=["sync"])

MAX_OPS = 200


class OpIn(BaseModel):
    op_id: str = Field(min_length=8, max_length=64)
    type: str
    payload: dict = {}


class OpsRequest(BaseModel):
    ops: list[OpIn] = Field(max_length=MAX_OPS)


class OpResult(BaseModel):
    op_id: str
    status: str  # applied | duplicate | rejected
    detail: str | None = None


async def _apply_shift(payload: dict, session: AsyncSession, user: User) -> None:
    """A whole shift recorded offline: clock-in, optional clock-out, float and drawer count."""
    if payload.get("attendance_id"):
        # Clock-out (and cash count) for a shift the server already has
        att = await session.get(Attendance, int(payload["attendance_id"]))
        if not att or att.org_id != user.org_id or att.user_id != user.id:
            raise HTTPException(status_code=404, detail="Shift not found")
        if att.clock_out is None:
            att.clock_out = datetime.fromisoformat(payload["clock_out"])
        if payload.get("closing_cash") is not None:
            att.closing_cash = payload["closing_cash"]
        await session.commit()
        return
    clock_in = datetime.fromisoformat(payload["clock_in"])
    clock_out = datetime.fromisoformat(payload["clock_out"]) if payload.get("clock_out") else None
    if clock_out is not None and clock_out < clock_in:
        raise HTTPException(status_code=422, detail="Shift ends before it starts")
    session.add(
        Attendance(
            user_id=user.id,
            org_id=user.org_id,
            branch_id=user.branch_id,
            clock_in=clock_in,
            clock_out=clock_out,
            date=clock_in.date(),
            opening_float=payload.get("opening_float"),
            closing_cash=payload.get("closing_cash"),
            shift_notes=payload.get("shift_notes"),
        )
    )
    await session.commit()


async def _apply_return(payload: dict, session: AsyncSession, user: User) -> None:
    """A return recorded offline. It carries no manager PIN (a PIN is never stored on a device),
    so only a manager or admin can send one; a cashier's return has to be made online."""
    if user.role == UserRole.CASHIER:
        raise HTTPException(status_code=403, detail="A manager or admin PIN is required. Make this return while online.")
    body = OrderReturnCreate(**{k: v for k, v in payload.items() if k != "order_id"})
    order = await OrderRepository(session).get_with_items(int(payload["order_id"]))
    if not order or order.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Order not found")
    await OrderService(session).return_items(order, user.id, user.name, body)


async def _apply(op: OpIn, session: AsyncSession, user: User) -> None:
    if op.type == "expense.create":
        await create_expenditure(ExpenditureCreate(**op.payload), session, user)
    elif op.type == "stock.adjust":
        await adjust_inventory(ManualAdjustRequest(**op.payload), session, user)
    elif op.type == "order.return":
        await _apply_return(op.payload, session, user)
    elif op.type == "stock.count":
        await apply_offline_count(op.payload, session, user)
    elif op.type == "attendance.shift":
        await _apply_shift(op.payload, session, user)
    else:
        raise HTTPException(status_code=400, detail=f"Unknown operation type '{op.type}'")


@router.post("/ops", response_model=list[OpResult])
async def receive_ops(
    body: OpsRequest,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[OpResult]:
    await touch_sync(session, current_user.org_id)
    ids = [o.op_id for o in body.ops]
    seen = set(
        (
            await session.execute(
                select(SyncOp.op_id).where(SyncOp.org_id == current_user.org_id, SyncOp.op_id.in_(ids))
            )
        ).scalars()
    )
    results: list[OpResult] = []
    for op in body.ops:
        if op.op_id in seen:
            results.append(OpResult(op_id=op.op_id, status="duplicate"))
            continue
        status, detail = "applied", None
        # Staged before the work so the work's own commit saves both together: a crash can never
        # leave the change applied without the record that stops a retry applying it again.
        session.add(
            SyncOp(org_id=current_user.org_id, op_id=op.op_id, user_id=current_user.id,
                   type=op.type, status="applied")
        )
        try:
            await _apply(op, session, current_user)
            await session.commit()
        except (HTTPException, KeyError, ValueError, TypeError) as e:
            await session.rollback()
            status = "rejected"
            detail = str(e.detail) if isinstance(e, HTTPException) else f"Bad operation: {e}"
            session.add(
                SyncOp(org_id=current_user.org_id, op_id=op.op_id, user_id=current_user.id,
                       type=op.type, status=status, detail=detail)
            )
            await session.commit()
        except Exception:
            await session.rollback()
            raise  # unexpected: let the device retry later rather than record a false rejection
        seen.add(op.op_id)
        results.append(OpResult(op_id=op.op_id, status=status, detail=detail))
    return results
