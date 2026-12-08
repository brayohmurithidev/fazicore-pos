import re

from pydantic import BaseModel, Field, field_validator

from app.models.organization import OrgType
from app.schemas.user import UserOut


class OtpRequest(BaseModel):
    phone: str = Field(min_length=9, max_length=20)


class OtpVerify(BaseModel):
    phone: str = Field(min_length=9, max_length=20)
    code: str = Field(min_length=6, max_length=6)


class SignupComplete(BaseModel):
    signup_token: str
    phone: str = Field(min_length=9, max_length=20)
    business_name: str = Field(min_length=2, max_length=120)
    business_type: OrgType
    owner_name: str = Field(min_length=2, max_length=100)
    pin: str
    device_id: str | None = Field(default=None, max_length=100)

    @field_validator("pin")
    @classmethod
    def _pin(cls, v: str) -> str:
        if not re.fullmatch(r"\d{4,6}", v):
            raise ValueError("PIN must be 4 to 6 digits")
        return v


class PresetOut(BaseModel):
    units: list[str]
    categories: list[str]
    scanner_mode: bool


class SignupResult(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    org_slug: str
    org_name: str
    trial_ends_at: str | None = None  # null until the first sale starts the clock
    user: UserOut
    preset: PresetOut
