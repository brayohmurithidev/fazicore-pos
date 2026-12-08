from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.base import TimestampMixin
from app.models.types import QTY


class StockCount(Base, TimestampMixin):
    """A stock take: staff count what is on the shelf, then stock is corrected to match."""
    __tablename__ = "stock_counts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    org_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), nullable=False, index=True)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"), nullable=True)
    name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="open", nullable=False)  # open | completed | cancelled
    created_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_by_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    lines: Mapped[list["StockCountLine"]] = relationship(
        "StockCountLine", back_populates="count", cascade="all, delete-orphan", order_by="StockCountLine.product_name"
    )


class StockCountLine(Base):
    __tablename__ = "stock_count_lines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    count_id: Mapped[int] = mapped_column(ForeignKey("stock_counts.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    sku: Mapped[str | None] = mapped_column(String(100), nullable=True)
    barcode: Mapped[str | None] = mapped_column(String(100), nullable=True)
    unit: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # What the system said when the count started. Sales made while counting are kept:
    # the correction is counted - expected, added to whatever stock is now.
    expected_qty: Mapped[float] = mapped_column(QTY, nullable=False, default=0)
    counted_qty: Mapped[float | None] = mapped_column(QTY, nullable=True)
    applied_change: Mapped[float | None] = mapped_column(QTY, nullable=True)

    count: Mapped["StockCount"] = relationship("StockCount", back_populates="lines")
