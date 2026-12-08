"""Shop-facing plan purchase (Fazilabs' own Paystack account).

  GET  /billing/plans                 — purchasable plans + prices
  POST /billing/checkout              — start a Paystack payment, returns authorization_url
  GET  /billing/verify/{reference}    — confirm a payment and activate the plan
"""
import logging
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_session
from app.core.deps import require_roles
from app.models.organization import Organization
from app.models.subscription import Plan
from app.models.user import User, UserRole
from app.services import platform_billing as pb

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/billing", tags=["billing"])


class PlanOut(BaseModel):
    slug: str
    name: str
    price_monthly: int
    price_annual: int


class CheckoutIn(BaseModel):
    plan_slug: str
    interval: Literal["monthly", "annual"] = "monthly"


class CheckoutOut(BaseModel):
    reference: str
    authorization_url: str
    amount: int


@router.get("/config")
async def billing_config(_: Annotated[User, Depends(require_roles(UserRole.ADMIN))]):
    """Lets the app show the Paystack option only when the platform key is set."""
    return {"paystack_enabled": bool(settings.PAYSTACK_PLATFORM_SECRET_KEY)}


@router.get("/plans", response_model=list[PlanOut])
async def list_plans(
    _: Annotated[User, Depends(require_roles(UserRole.ADMIN))],
    session: Annotated[AsyncSession, Depends(get_session)],
):
    plans = (await session.scalars(
        select(Plan).where(Plan.is_active.is_(True), Plan.price_monthly > 0).order_by(Plan.sort_order)
    )).all()
    return [PlanOut(slug=p.slug, name=p.name, price_monthly=int(p.price_monthly),
                    price_annual=int(p.price_annual)) for p in plans]


@router.post("/checkout", response_model=CheckoutOut)
async def checkout(
    body: CheckoutIn,
    user: Annotated[User, Depends(require_roles(UserRole.ADMIN))],
    session: Annotated[AsyncSession, Depends(get_session)],
):
    plan = await session.scalar(select(Plan).where(Plan.slug == body.plan_slug, Plan.is_active.is_(True)))
    if not plan:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Plan not found")
    org = await session.get(Organization, user.org_id)
    email = user.email or org.email or f"org{org.id}@billing.fazilabs.com"
    try:
        return await pb.start_checkout(org, email, plan, body.interval,
                                       callback_url=f"{settings.WEBAPP_URL}/settings/billing")
    except pb.BillingError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except Exception as exc:
        logger.exception("Paystack checkout failed")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Payment provider error") from exc


@router.get("/verify/{reference}")
async def verify(
    reference: str,
    user: Annotated[User, Depends(require_roles(UserRole.ADMIN))],
    session: Annotated[AsyncSession, Depends(get_session)],
):
    if not reference.startswith(f"{pb.REF_PREFIX}{user.org_id}-"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Reference not found")
    try:
        return {"result": await pb.verify_and_apply(session, reference)}
    except pb.BillingError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except Exception as exc:
        logger.exception("Paystack verify failed")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Payment provider error") from exc
