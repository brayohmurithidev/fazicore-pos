import asyncio

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.deps import get_current_active_user
from app.models.device_token import DeviceToken
from app.models.user import User
from app.services.push import send_now

router = APIRouter(prefix="/devices", tags=["devices"])


class TokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=300)
    platform: str = Field("android", max_length=20)


@router.post("/register", status_code=status.HTTP_204_NO_CONTENT)
async def register_device(
    data: TokenIn,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> None:
    """This phone wants push notifications for the signed-in person. A phone belongs to one person at a time."""
    row = (await session.execute(select(DeviceToken).where(DeviceToken.token == data.token))).scalar_one_or_none()
    if row is None:
        session.add(DeviceToken(org_id=current_user.org_id, user_id=current_user.id, token=data.token, platform=data.platform))
    else:
        row.org_id, row.user_id, row.platform = current_user.org_id, current_user.id, data.platform
    await session.commit()


@router.post("/unregister", status_code=status.HTTP_204_NO_CONTENT)
async def unregister_device(
    data: TokenIn,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> None:
    await session.execute(delete(DeviceToken).where(DeviceToken.token == data.token, DeviceToken.user_id == current_user.id))
    await session.commit()


_pending: set = set()


async def _later(tokens: list[str], delay: int) -> None:
    await asyncio.sleep(delay)
    await send_now(tokens, "Fazistore POS", "Test notification: push is working.")


@router.post("/test")
async def test_push(
    delay: int = Query(0, ge=0, le=30, description="Seconds to wait first, so the app can be closed"),
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> dict:
    """Send a test notification to this person's own phones and say what happened."""
    tokens = list((await session.execute(
        select(DeviceToken.token).where(DeviceToken.user_id == current_user.id)
    )).scalars().all())
    if not tokens:
        return {"ok": False, "devices": 0, "detail": "This phone has not registered for notifications yet. Sign out, sign in, and allow notifications."}
    if delay:
        # Android shows no banner while the app is open: send after a pause so it can be closed first
        task = asyncio.create_task(_later(tokens, delay))
        _pending.add(task)
        task.add_done_callback(_pending.discard)
        return {"ok": True, "devices": len(tokens),
                "detail": f"Close the app now (swipe it away). A test notification arrives in about {delay} seconds."}
    problem = await send_now(tokens, "Fazistore POS", "Test notification: push is working.")
    return {"ok": problem is None, "devices": len(tokens), "detail": problem or "Sent. It should arrive in a few seconds."}
