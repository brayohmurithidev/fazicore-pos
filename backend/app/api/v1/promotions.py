"""Promotions: automatic offers set up by managers and applied by the till."""
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import diff, log_action
from app.core.database import get_session
from app.core.deps import get_current_active_user
from app.models.promotion import Promotion
from app.models.user import User, UserRole

router = APIRouter(prefix="/promotions", tags=["promotions"])

PromoType = Literal["percent_off", "amount_off", "buy_x_get_y", "bundle_price", "spend_discount"]


def _require_manager(user: User) -> None:
    if user.role not in (UserRole.ADMIN, UserRole.MANAGER):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Manager or admin access required")


class PromotionIn(BaseModel):
    name: str
    type: PromoType
    scope: Literal["all", "category", "product"] = "all"
    category_ids: list[int] = []
    product_ids: list[int] = []
    value: float = 0
    buy_qty: int | None = None
    get_qty: int | None = None
    min_spend: float | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    days: list[int] = []
    start_time: str | None = None
    end_time: str | None = None
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Give the promotion a name")
        return v

    @field_validator("days")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("Days must be 0 (Sunday) to 6 (Saturday)")
        return sorted(set(v))

    @field_validator("start_time", "end_time")
    @classmethod
    def _clock(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        try:
            h, m = v.split(":")
            ok = 0 <= int(h) <= 23 and 0 <= int(m) <= 59 and len(m) == 2
        except ValueError:
            ok = False
        if not ok:
            raise ValueError("Use a time like 17:00")
        return f"{int(h):02d}:{m}"

    @model_validator(mode="after")
    def _check(self) -> "PromotionIn":
        t = self.type
        if t == "spend_discount":
            self.scope = "all"  # a spend offer looks at the whole cart
            if not self.min_spend or self.min_spend <= 0:
                raise ValueError("Set the amount a customer must spend")
        if self.scope == "category" and not self.category_ids:
            raise ValueError("Choose at least one category")
        if self.scope == "product" and not self.product_ids:
            raise ValueError("Choose at least one product")
        if t in ("percent_off", "spend_discount") and not (0 < self.value <= 100):
            raise ValueError("Percent must be between 1 and 100")
        if t in ("amount_off", "bundle_price") and self.value <= 0:
            raise ValueError("Enter an amount greater than zero")
        if t == "buy_x_get_y":
            if not self.buy_qty or self.buy_qty < 1 or not self.get_qty or self.get_qty < 1:
                raise ValueError("Enter how many to buy and how many are free")
        if t == "bundle_price" and (not self.buy_qty or self.buy_qty < 2):
            raise ValueError("A bundle needs at least 2 items")
        if (self.start_time is None) != (self.end_time is None):
            raise ValueError("Set both the start time and the end time, or neither")
        if self.starts_on and self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("The end date is before the start date")
        return self


class PromotionOut(BaseModel):
    id: int
    name: str
    type: str
    scope: str
    category_ids: list[int]
    product_ids: list[int]
    value: float
    buy_qty: int | None
    get_qty: int | None
    min_spend: float | None
    starts_on: date | None
    ends_on: date | None
    days: list[int]
    start_time: str | None = None
    end_time: str | None = None
    is_active: bool

    model_config = {"from_attributes": True}


_FIELDS = ("name", "type", "scope", "category_ids", "product_ids", "value", "buy_qty", "get_qty",
           "min_spend", "starts_on", "ends_on", "days", "start_time", "end_time", "is_active")


async def _get(session: AsyncSession, promo_id: int, user: User) -> Promotion:
    p = await session.get(Promotion, promo_id)
    if p is None or p.org_id != user.org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Promotion not found")
    return p


@router.get("/", response_model=list[PromotionOut])
async def list_promotions(
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[Promotion]:
    _require_manager(current_user)
    rows = await session.execute(
        select(Promotion).where(Promotion.org_id == current_user.org_id).order_by(Promotion.id.desc())
    )
    return list(rows.scalars().all())


@router.get("/current", response_model=list[PromotionOut])
async def current_promotions(
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[Promotion]:
    """What the till should apply: switched on and not yet ended.

    Start date and weekday are checked on the till, in the shop's own time zone.
    The end date gets a day of slack here for the same reason.
    """
    cutoff = datetime.now(timezone.utc).date() - timedelta(days=1)
    rows = await session.execute(
        select(Promotion).where(
            Promotion.org_id == current_user.org_id,
            Promotion.is_active == True,  # noqa: E712
            (Promotion.ends_on.is_(None)) | (Promotion.ends_on >= cutoff),
        )
    )
    return list(rows.scalars().all())


@router.post("/", response_model=PromotionOut, status_code=status.HTTP_201_CREATED)
async def create_promotion(
    body: PromotionIn,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> Promotion:
    _require_manager(current_user)
    p = Promotion(org_id=current_user.org_id, **body.model_dump())
    session.add(p)
    await session.flush()
    await log_action(session, current_user, "offer.created", "promotion", p.id, getattr(p, "name", None), {})
    await session.commit()
    await session.refresh(p)
    return p


@router.put("/{promo_id}", response_model=PromotionOut)
async def update_promotion(
    promo_id: int,
    body: PromotionIn,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> Promotion:
    _require_manager(current_user)
    p = await _get(session, promo_id, current_user)
    changes = diff(p, body.model_dump())
    for k, v in body.model_dump().items():
        setattr(p, k, v)
    if changes:
        await log_action(session, current_user, "offer.updated", "promotion", p.id, getattr(p, "name", None), {"changes": changes})
    await session.commit()
    await session.refresh(p)
    return p


@router.delete("/{promo_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_promotion(
    promo_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> None:
    _require_manager(current_user)
    p = await _get(session, promo_id, current_user)
    await log_action(session, current_user, "offer.deleted", "promotion", p.id, getattr(p, "name", None), {})
    await session.delete(p)
    await session.commit()
