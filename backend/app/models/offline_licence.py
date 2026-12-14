from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, Integer, Numeric, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class OfflineLicence(Base):
    """Record of a one-time licence sold for the offline edition. The licence itself is signed on the
    owner's own machine (the private key never reaches this server); this only keeps the record."""
    __tablename__ = "offline_licences"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    licence_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    business: Mapped[str] = mapped_column(String(200), nullable=False)
    contact_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    contact_phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    platform: Mapped[str] = mapped_column(String(20), nullable=False, default="windows")
    fingerprint: Mapped[str | None] = mapped_column(String(200), nullable=True)
    request_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    licence: Mapped[str] = mapped_column(Text, nullable=False)
    price: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    issued_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    updates_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")  # active | revoked
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
