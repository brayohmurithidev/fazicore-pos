from datetime import datetime

from pydantic import BaseModel

from app.schemas.qty import Qty

from app.models.inventory import TransactionType


class InventoryUpdate(BaseModel):
    quantity: Qty
    notes: str | None = None


class StockTransferRequest(BaseModel):
    from_branch_id: int
    to_branch_id: int
    product_id: int
    quantity: Qty
    notes: str | None = None


class InventoryOut(BaseModel):
    id: int
    product_id: int
    product_name: str | None = None
    branch_id: int | None = None
    branch_name: str | None = None
    parent_product_id: int | None = None
    parent_name: str | None = None
    quantity: Qty
    reserved_quantity: Qty
    low_stock_threshold: Qty
    location: str | None

    model_config = {"from_attributes": True}
