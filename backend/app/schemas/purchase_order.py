from datetime import date, datetime

from pydantic import BaseModel

from app.schemas.qty import Qty

from app.models.purchase_order import POStatus


class POItemCreate(BaseModel):
    product_id: int | None = None
    product_name: str | None = None
    quantity: Qty
    unit_cost: float
    expiry_date: date | None = None
    unit_id: int | None = None
    unit_name: str | None = None
    conversion_factor: float = 1.0


class PurchaseOrderCreate(BaseModel):
    supplier: str
    branch_id: int | None = None
    items: list[POItemCreate]


class POItemOut(BaseModel):
    id: int
    product_id: int | None
    product_name: str
    quantity: Qty
    unit_cost: float
    expiry_date: date | None = None
    unit_id: int | None = None
    unit_name: str | None = None
    conversion_factor: float = 1.0

    model_config = {"from_attributes": True}


class PurchaseOrderOut(BaseModel):
    id: int
    po_number: str
    supplier: str
    branch_id: int | None
    branch_name: str | None = None
    status: POStatus
    total: float
    items: list[POItemOut] = []
    created_at: datetime

    model_config = {"from_attributes": True}
