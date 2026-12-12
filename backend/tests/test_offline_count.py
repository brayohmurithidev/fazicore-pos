from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.v1.stock_counts import apply_offline_count
from app.models.user import UserRole

CASHIER = SimpleNamespace(id=1, org_id=1, branch_id=1, role=UserRole.CASHIER, name="C")
MANAGER = SimpleNamespace(id=2, org_id=1, branch_id=1, role=UserRole.MANAGER, name="M")


@pytest.mark.asyncio
async def test_cashier_cannot_send_a_stock_take():
    with pytest.raises(HTTPException) as e:
        await apply_offline_count({"lines": []}, MagicMock(), CASHIER)
    assert e.value.status_code == 403


@pytest.mark.asyncio
async def test_empty_stock_take_is_refused():
    s = MagicMock()
    s.scalar = AsyncMock(return_value=1)
    res = MagicMock()
    res.scalars.return_value.all.return_value = []
    s.execute = AsyncMock(return_value=res)
    with pytest.raises(HTTPException) as e:
        await apply_offline_count({"branch_id": 1, "lines": []}, s, MANAGER)
    assert e.value.status_code == 422
