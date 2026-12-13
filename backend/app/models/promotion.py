from datetime import date
from typing import Any

from sqlalchemy import JSON, Boolean, Date, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.base import TimestampMixin


class Promotion(Base, TimestampMixin):
    """An automatic offer the till applies when the cart qualifies.

    type: percent_off | amount_off | buy_x_get_y | bundle_price | spend_discount
    scope: all | category | product (spend_discount is always whole-cart)
    value means: the percent (percent_off, spend_discount), the KES off per item
    (amount_off), or the bundle price (bundle_price).
    """
    __tablename__ = "promotions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    org_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)
    scope: Mapped[str] = mapped_column(String(10), nullable=False, default="all")
    category_ids: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    product_ids: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    value: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False, default=0)
    buy_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    get_qty: Mapped[int | None] = mapped_column(Integer, nullable=True)
    min_spend: Mapped[float | None] = mapped_column(Numeric(12, 2), nullable=True)
    starts_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    ends_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    # JS weekday numbers (0 = Sunday ... 6 = Saturday). Empty means every day.
    days: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    # Happy hour: 'HH:MM' shop-local times. Both empty = all day. start > end means it runs past midnight.
    start_time: Mapped[str | None] = mapped_column(String(5), nullable=True)
    end_time: Mapped[str | None] = mapped_column(String(5), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
