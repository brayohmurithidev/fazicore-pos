from sqlalchemy import ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base
from app.models.base import TimestampMixin


class TrialClaim(Base, TimestampMixin):
    """One row per free trial handed out. Phone and device are stored as peppered
    hashes: enough to stop repeat trials, useless if the table leaks."""

    __tablename__ = "trial_claims"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    phone_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    device_hash: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    org_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), nullable=False, index=True)
