from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_action
from app.core.database import get_session
from app.core.branch_scope import scoped_branch
from app.core.deps import get_current_active_user
from app.models.user import User, UserRole
from app.repositories.attendance import AttendanceRepository
from app.schemas.attendance import AttendanceOut, ClockInRequest, ClockOutRequest, OpeningFloatRequest

router = APIRouter(prefix="/attendance", tags=["attendance"])


def _out(r, user_name: str | None = None) -> AttendanceOut:
    return AttendanceOut(
        id=r.id,
        user_id=r.user_id,
        org_id=r.org_id,
        branch_id=r.branch_id,
        clock_in=r.clock_in,
        clock_out=r.clock_out,
        date=r.date,
        user_name=user_name or (r.user.name if hasattr(r, "user") and r.user else None),
        opening_float=float(r.opening_float) if r.opening_float is not None else None,
        closing_cash=float(r.closing_cash) if r.closing_cash is not None else None,
        shift_notes=r.shift_notes,
    )


@router.post("/clock-in", response_model=AttendanceOut)
async def clock_in(
    body: ClockInRequest = ClockInRequest(),
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> AttendanceOut:
    repo = AttendanceRepository(session)
    existing = await repo.get_active(current_user.id)
    if existing:
        return _out(existing)
    record = await repo.clock_in(current_user.id, current_user.org_id, current_user.branch_id, body.opening_float)
    return _out(record)


@router.post("/clock-out", response_model=AttendanceOut)
async def clock_out(
    body: ClockOutRequest,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> AttendanceOut:
    repo = AttendanceRepository(session)
    # Only your own shift (or another in your shop, for a manager) can be closed
    mine = await repo.get_by_id(body.attendance_id)
    if mine is None or mine.org_id != current_user.org_id or (
        mine.user_id != current_user.id and current_user.role not in (UserRole.ADMIN, UserRole.MANAGER)
    ):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance record not found")
    record = await repo.clock_out(body.attendance_id, body.closing_cash, body.shift_notes)
    if not record:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attendance record not found")
    await log_action(session, current_user, "shift.closed", "attendance", record.id, None,
                     {"closing_cash": float(body.closing_cash) if body.closing_cash is not None else None,
                      "opening_float": float(record.opening_float) if record.opening_float is not None else None,
                      "notes": body.shift_notes, "shift_owner_id": record.user_id})
    await session.commit()
    return _out(record)


@router.post("/opening-float", response_model=AttendanceOut)
async def set_opening_float(
    body: OpeningFloatRequest,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> AttendanceOut:
    """Record the cash the till started the shift with (only while the shift is open)."""
    repo = AttendanceRepository(session)
    record = await repo.get_active(current_user.id)
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No open shift")
    old_float = record.opening_float
    record.opening_float = body.opening_float
    await log_action(session, current_user, "shift.float_set", "attendance", record.id, None,
                     {"opening_float": [float(old_float) if old_float is not None else None, float(body.opening_float)]})
    await session.commit()
    return _out(record)


@router.get("/status", response_model=AttendanceOut | None)
async def get_status(
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> AttendanceOut | None:
    repo = AttendanceRepository(session)
    record = await repo.get_active(current_user.id)
    return _out(record) if record else None


@router.get("/", response_model=list[AttendanceOut])
async def list_attendance(
    for_date: date | None = None,
    branch_id: int | None = None,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[AttendanceOut]:
    repo = AttendanceRepository(session)
    records = await repo.get_by_org(current_user.org_id, for_date, scoped_branch(current_user, branch_id))
    return [_out(r) for r in records]
