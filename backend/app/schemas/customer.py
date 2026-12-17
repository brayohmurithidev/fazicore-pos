from datetime import datetime

from pydantic import BaseModel, EmailStr, field_validator

from app.schemas.kra_pin import clean_kra_pin


class CustomerCreate(BaseModel):
    name: str
    email: EmailStr | None = None
    phone: str | None = None
    address: str | None = None
    notes: str | None = None
    kra_pin: str | None = None

    @field_validator("kra_pin")
    @classmethod
    def _clean_pin(cls, v: str | None) -> str | None:
        return clean_kra_pin(v)


class CustomerUpdate(BaseModel):
    name: str | None = None
    email: EmailStr | None = None
    phone: str | None = None
    address: str | None = None
    notes: str | None = None
    kra_pin: str | None = None
    is_active: bool | None = None

    @field_validator("kra_pin")
    @classmethod
    def _clean_pin(cls, v: str | None) -> str | None:
        return clean_kra_pin(v)


class CustomerOut(BaseModel):
    id: int
    name: str
    email: str | None
    phone: str | None
    address: str | None
    notes: str | None
    kra_pin: str | None = None
    loyalty_points: int
    total_spent: float
    total_orders: int
    credit_balance: float = 0
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}
