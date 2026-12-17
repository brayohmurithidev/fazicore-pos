from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.schemas.kra_pin import clean_kra_pin
from app.schemas.qty import Qty

from app.models.order import OrderStatus, PaymentMethod, PaymentStatus


class OrderItemEdit(BaseModel):
    product_id: int | None = None
    product_name: str
    product_sku: str | None = None
    quantity: Qty
    unit_price: float
    discount_amount: float = 0
    unit_id: int | None = None
    unit_name: str | None = None
    conversion_factor: float = 1.0


class OrderEdit(BaseModel):
    items: list[OrderItemEdit]
    discount_amount: float = 0
    notes: str | None = None
    pin: str | None = None  # required when caller is cashier


class OrderVoid(BaseModel):
    reason: str | None = None
    pin: str | None = None  # required when caller is cashier


class ReturnLine(BaseModel):
    order_item_id: int
    quantity: Qty


class OrderReturnCreate(BaseModel):
    items: list[ReturnLine]
    refund_method: str | None = None  # cash | mpesa | credit_balance; default follows the sale
    reason: str | None = None
    restock: bool = True
    pin: str | None = None  # required when caller is cashier


class OrderReturnOut(BaseModel):
    id: int
    order_id: int
    refund_amount: float
    refund_method: str
    reason: str | None = None
    restocked: bool

    model_config = {"from_attributes": True}


class OrderItemCreate(BaseModel):
    product_id: int | None = None
    product_name: str
    product_sku: str | None = None
    quantity: Qty
    unit_price: float
    discount_amount: float = 0
    unit_id: int | None = None
    unit_name: str | None = None
    conversion_factor: float = 1.0


class OrderCreate(BaseModel):
    customer_id: int | None = None
    branch_id: int | None = None
    payment_method: PaymentMethod
    items: list[OrderItemCreate]
    discount_amount: float = 0
    amount_paid: float
    mpesa_ref: str | None = None
    mpesa_amount: float = 0
    cash_amount: float = 0
    credit_customer_name: str | None = None
    credit_customer_phone: str | None = None
    customer_kra_pin: str | None = None
    notes: str | None = None
    idempotency_key: str | None = None
    loyalty_points_redeemed: int = 0
    # Till-side fields, sent by the mobile app. A sale with recorded_at_till set
    # has already been handed to the customer, so the server records it even
    # when stock is short and flags it for review instead of rejecting it.
    recorded_at_till: bool = False
    offline: bool = False
    device_id: str | None = Field(default=None, max_length=64)
    receipt_ref: str | None = Field(default=None, max_length=40)
    client_created_at: datetime | None = None


    @field_validator("customer_kra_pin")
    @classmethod
    def _clean_pin(cls, v: str | None) -> str | None:
        return clean_kra_pin(v)


class OrderItemOut(BaseModel):
    id: int
    product_id: int | None
    product_name: str
    product_sku: str | None
    quantity: Qty
    unit_price: float
    discount_amount: float
    total: float
    unit_id: int | None = None
    unit_name: str | None = None
    conversion_factor: float = 1.0
    returned_quantity: Qty = 0

    model_config = {"from_attributes": True}


class OrderOut(BaseModel):
    id: int
    org_id: int
    branch_id: int | None
    order_number: str
    customer_id: int | None
    cashier_id: int
    cashier_name: str | None = None
    status: OrderStatus
    payment_method: PaymentMethod

    @field_validator('payment_method', mode='before')
    @classmethod
    def _coerce_payment_method(cls, v: object) -> PaymentMethod:
        if isinstance(v, PaymentMethod):
            return v
        s = str(v).lower()
        try:
            return PaymentMethod(s)
        except ValueError:
            # Legacy values that the migration should have removed; fall back gracefully.
            _legacy: dict[str, PaymentMethod] = {
                'card': PaymentMethod.MPESA,
                'airtel': PaymentMethod.MPESA,
                'bank_transfer': PaymentMethod.MPESA,
                'cheque': PaymentMethod.MPESA,
                'other': PaymentMethod.MPESA,
                'split': PaymentMethod.MPESA_CASH,
            }
            return _legacy.get(s, PaymentMethod.CASH)
    payment_status: PaymentStatus
    subtotal: float
    tax_amount: float
    discount_amount: float
    total: float
    amount_paid: float
    change_given: float
    mpesa_ref: str | None
    mpesa_amount: float
    cash_amount: float
    credit_customer_name: str | None
    credit_customer_phone: str | None
    customer_kra_pin: str | None = None
    notes: str | None
    voided_by: int | None = None
    voided_at: datetime | None = None
    void_reason: str | None = None
    edited_by: int | None = None
    edited_at: datetime | None = None
    items: list[OrderItemOut] = []
    receipt_ref: str | None = None
    device_id: str | None = None
    client_created_at: datetime | None = None
    is_offline: bool = False
    stock_mismatch: bool = False
    created_at: datetime

    model_config = {"from_attributes": True}
