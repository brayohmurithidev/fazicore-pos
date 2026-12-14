from app.services.activity import touch_login
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.redis import get_redis
from app.schemas.auth import PinLoginRequest, PinResetConfirm, PinResetRequest, RefreshRequest, TokenResponse, VerifyPinRequest
from app.services import pin_security
from app.schemas.user import UserOut
from app.services.auth import AuthService

router = APIRouter(prefix="/auth", tags=["auth"])


@router.get("/users", response_model=list[UserOut])
async def list_org_users(
    org_slug: str = Query(..., description="Organization slug"),
    session: AsyncSession = Depends(get_session),
) -> list[UserOut]:
    service = AuthService(session)
    users = await service.get_org_users(org_slug)
    return [UserOut.model_validate(u) for u in users]


@router.post("/login", response_model=TokenResponse)
async def pin_login(
    body: PinLoginRequest,
    session: AsyncSession = Depends(get_session),
) -> TokenResponse:
    service = AuthService(session)
    access_token, refresh_token, user = await service.pin_login(
        body.org_slug, body.user_id, body.pin
    )
    await touch_login(session, user.org_id, user.name)
    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=UserOut.model_validate(user),
    )


@router.post("/verify-pin")
async def verify_pin(
    body: VerifyPinRequest,
    session: AsyncSession = Depends(get_session),
) -> dict:
    service = AuthService(session)
    valid, user = await service.verify_pin(body.org_slug, body.user_id, body.pin)
    return {
        "valid": valid,
        "role": user.role.value if user else None,
        "name": user.name if user else None,
    }


@router.post("/refresh")
async def refresh_token(
    body: RefreshRequest,
    session: AsyncSession = Depends(get_session),
) -> dict:
    service = AuthService(session)
    access_token = await service.refresh(body.refresh_token)
    return {"access_token": access_token, "token_type": "bearer"}


@router.post("/pin-reset/request")
async def pin_reset_request(body: PinResetRequest, session: AsyncSession = Depends(get_session)) -> dict:
    """Admin only: texts a 6-digit code to the business phone on file."""
    try:
        return await pin_security.request_reset(session, await get_redis(), body.org_slug, body.user_id)
    except pin_security.ResetError as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail)


@router.post("/pin-reset/confirm")
async def pin_reset_confirm(body: PinResetConfirm, session: AsyncSession = Depends(get_session)) -> dict:
    try:
        await pin_security.confirm_reset(session, await get_redis(), body.org_slug, body.user_id, body.code, body.new_pin)
    except pin_security.ResetError as e:
        raise HTTPException(status_code=e.status_code, detail=e.detail)
    return {"ok": True}
