from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.v1 import sync_ops
from app.api.v1.sync_ops import OpIn, OpsRequest, receive_ops
from app.models.user import UserRole

USER = SimpleNamespace(id=1, org_id=1, branch_id=1, role=UserRole.CASHIER)


def _session(seen=()):
    s = MagicMock()
    s.add = MagicMock()
    s.commit = AsyncMock()
    s.rollback = AsyncMock()
    res = MagicMock()
    res.scalars.return_value = list(seen)
    s.execute = AsyncMock(return_value=res)
    return s


def _ops(*pairs):
    return OpsRequest(ops=[OpIn(op_id=i, type=t, payload=p) for i, t, p in pairs])


@pytest.mark.asyncio
async def test_duplicate_op_is_skipped(monkeypatch):
    applied = AsyncMock()
    monkeypatch.setattr(sync_ops, "_apply", applied)
    out = await receive_ops(_ops(("op-00000001", "expense.create", {})), _session(seen=["op-00000001"]), USER)
    assert out[0].status == "duplicate"
    applied.assert_not_awaited()


@pytest.mark.asyncio
async def test_applied_op_is_recorded_once(monkeypatch):
    monkeypatch.setattr(sync_ops, "_apply", AsyncMock())
    s = _session()
    out = await receive_ops(_ops(("op-00000002", "expense.create", {})), s, USER)
    assert out[0].status == "applied"
    assert s.add.call_count == 1


@pytest.mark.asyncio
async def test_rejected_op_does_not_stop_the_batch(monkeypatch):
    async def fake(op, session, user):
        if op.op_id == "op-00000003":
            raise HTTPException(status_code=403, detail="Only stock staff can change stock")

    monkeypatch.setattr(sync_ops, "_apply", fake)
    s = _session()
    out = await receive_ops(
        _ops(("op-00000003", "stock.adjust", {}), ("op-00000004", "expense.create", {})), s, USER
    )
    assert [o.status for o in out] == ["rejected", "applied"]
    assert "stock staff" in out[0].detail
    s.rollback.assert_awaited()


@pytest.mark.asyncio
async def test_unknown_type_is_rejected():
    s = _session()
    out = await receive_ops(_ops(("op-00000005", "nope.nothing", {})), s, USER)
    assert out[0].status == "rejected"
    assert "Unknown" in out[0].detail


@pytest.mark.asyncio
async def test_shift_with_end_before_start_is_rejected():
    s = _session()
    payload = {"clock_in": "2026-12-12T10:00:00+00:00", "clock_out": "2026-12-12T09:00:00+00:00"}
    out = await receive_ops(_ops(("op-00000006", "attendance.shift", payload)), s, USER)
    assert out[0].status == "rejected"


@pytest.mark.asyncio
async def test_stock_count_op_goes_to_the_count_handler(monkeypatch):
    handler = AsyncMock()
    monkeypatch.setattr(sync_ops, "apply_offline_count", handler)
    s = _session()
    out = await receive_ops(_ops(("op-00000005", "stock.count", {"lines": []})), s, USER)
    assert out[0].status == "applied"
    handler.assert_awaited_once()


@pytest.mark.asyncio
async def test_cashier_cannot_send_an_offline_return():
    with pytest.raises(HTTPException) as e:
        await sync_ops._apply_return({"order_id": 1, "items": []}, MagicMock(), USER)
    assert e.value.status_code == 403


@pytest.mark.asyncio
async def test_offline_clock_out_updates_the_existing_shift():
    att = SimpleNamespace(org_id=1, user_id=1, clock_out=None, closing_cash=None)
    s = MagicMock()
    s.get = AsyncMock(return_value=att)
    s.commit = AsyncMock()
    await sync_ops._apply_shift(
        {"attendance_id": 5, "clock_out": "2026-12-12T18:00:00+00:00", "closing_cash": 1200}, s, USER)
    assert att.clock_out is not None and att.closing_cash == 1200


@pytest.mark.asyncio
async def test_offline_clock_out_of_someone_elses_shift_is_refused():
    att = SimpleNamespace(org_id=1, user_id=99, clock_out=None, closing_cash=None)
    s = MagicMock()
    s.get = AsyncMock(return_value=att)
    with pytest.raises(HTTPException) as e:
        await sync_ops._apply_shift({"attendance_id": 5, "clock_out": "2026-12-12T18:00:00+00:00"}, s, USER)
    assert e.value.status_code == 404
