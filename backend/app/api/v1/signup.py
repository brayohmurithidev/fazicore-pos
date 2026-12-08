from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session
from app.core.redis import get_redis
from app.repositories.user import UserRepository
from app.schemas.signup import OtpRequest, OtpVerify, SignupComplete, SignupResult
from app.services import signup as svc

router = APIRouter(prefix="/signup", tags=["signup"])


def _ip(request: Request) -> str:
    return request.headers.get("x-real-ip") or (request.client.host if request.client else "unknown")


def _raise(e: svc.SignupError):
    raise HTTPException(status_code=e.status_code, detail=e.detail)


@router.post("/otp/request")
async def otp_request(body: OtpRequest, request: Request, session: AsyncSession = Depends(get_session)) -> dict:
    try:
        ttl = await svc.request_otp(session, await get_redis(), body.phone, _ip(request))
    except svc.SignupError as e:
        _raise(e)
    return {"sent": True, "expires_in": ttl}


@router.post("/otp/verify")
async def otp_verify(body: OtpVerify) -> dict:
    try:
        token = await svc.verify_otp(await get_redis(), body.phone, body.code)
    except svc.SignupError as e:
        _raise(e)
    return {"signup_token": token}


@router.post("/complete", response_model=SignupResult, status_code=201)
async def complete(body: SignupComplete, session: AsyncSession = Depends(get_session)) -> SignupResult:
    try:
        r = await svc.complete_signup(
            session, await get_redis(),
            signup_token=body.signup_token, phone=body.phone, business_name=body.business_name,
            business_type=body.business_type, owner_name=body.owner_name, pin=body.pin,
            device_id=body.device_id,
        )
    except svc.SignupError as e:
        _raise(e)
    user = await UserRepository(session).get(r["user_id"])
    org = r["org"]
    return SignupResult(
        access_token=r["access_token"], refresh_token=r["refresh_token"],
        org_slug=org.slug, org_name=org.name, trial_ends_at=org.trial_ends_at.isoformat() if org.trial_ends_at else None,
        user=user, preset=r["preset"],
    )
