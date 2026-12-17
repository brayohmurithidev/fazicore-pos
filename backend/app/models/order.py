import enum
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Integer, Numeric, String, Text, TypeDecorator, false as sa_false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.models.types import QTY
from app.models.base import TimestampMixin


class OrderStatus(str, enum.Enum):
    PENDING = "pending"
    COMPLETED = "completed"
    REFUNDED = "refunded"
    CANCELLED = "cancelled"
    VOIDED = "voided"


class PaymentMethod(str, enum.Enum):
    CASH = "cash"
    MPESA = "mpesa"
    CREDIT = "credit"
    MPESA_CASH = "mpesa_cash"


class PaymentStatus(str, enum.Enum):
    PENDING = "pending"
    PAID = "paid"
    PARTIAL = "partial"
    REFUNDED = "refunded"


_LEGACY_PAYMENT: dict[str, PaymentMethod] = {
    "card": PaymentMethod.MPESA,
    "airtel": PaymentMethod.MPESA,
    "bank_transfer": PaymentMethod.MPESA,
    "cheque": PaymentMethod.MPESA,
    "other": PaymentMethod.MPESA,
    "split": PaymentMethod.MPESA_CASH,
}


class _PaymentMethodType(TypeDecorator):
    """Stores payment_method as plain text; coerces case-insensitively on load.

    Bypasses all SQLAlchemy native-enum label lookup so the column works
    regardless of whether the DB has uppercase or lowercase PG enum labels,
    or is plain text after migration.
    """
    impl = String(20)
    cache_ok = True

    def process_bind_param(self, value: Any, dialect: Any) -> str | None:
        if value is None:
            return None
        if isinstance(value, PaymentMethod):
            return value.value
        return str(value).lower()

    def process_result_value(self, value: Any, dialect: Any) -> PaymentMethod | None:
        if value is None:
            return None
        s = str(value).lower()
        try:
            return PaymentMethod(s)
        except ValueError:
            return _LEGACY_PAYMENT.get(s, PaymentMethod.CASH)


class Order(Base, TimestampMixin):
    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    org_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), nullable=False, index=True)
    branch_id: Mapped[int | None] = mapped_column(ForeignKey("branches.id"), nullable=True, index=True)
    order_number: Mapped[str] = mapped_column(String(50), unique=True, index=True, nullable=False)
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), nullable=True)
    cashier_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    cashier_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[OrderStatus] = mapped_column(Enum(OrderStatus), default=OrderStatus.PENDING, nullable=False)
    payment_method: Mapped[PaymentMethod] = mapped_column(_PaymentMethodType, nullable=False)
    payment_status: Mapped[PaymentStatus] = mapped_column(Enum(PaymentStatus), default=PaymentStatus.PENDING, nullable=False)
    subtotal: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    tax_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    discount_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    total: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    amount_paid: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    change_given: Mapped[float] = mapped_column(Numeric(12, 2), default=0, nullable=False)
    mpesa_ref: Mapped[str | None] = mapped_column(String(100), nullable=True)
    mpesa_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    cash_amount: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    credit_customer_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    credit_customer_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    # Buyer's KRA PIN when they asked for it on the receipt (also sent to eTIMS as custTin).
    customer_kra_pin: Mapped[str | None] = mapped_column(String(11), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True, index=True)
    # Till-side identity, set when the sale was rung up on a device (mobile app).
    # receipt_ref is the number printed on the customer's receipt; it is generated
    # on the device (device code + local counter) so it never needs the server.
    receipt_ref: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    client_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_offline: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sa_false(), nullable=False)
    # True when stock was short at sync time for a sale that had already happened.
    stock_mismatch: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sa_false(), nullable=False, index=True)
    voided_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    edited_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    customer: Mapped["Customer | None"] = relationship("Customer", back_populates="orders")
    cashier: Mapped["User"] = relationship("User")
    items: Mapped[list["OrderItem"]] = relationship("OrderItem", back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base, TimestampMixin):
    __tablename__ = "order_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), nullable=False)
    product_id: Mapped[int | None] = mapped_column(ForeignKey("products.id"), nullable=True)
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    product_sku: Mapped[str | None] = mapped_column(String(100), nullable=True)
    quantity: Mapped[float] = mapped_column(QTY, nullable=False)
    unit_price: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    discount_amount: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    total: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    # Multi-unit fields — null means base unit (conversion_factor=1)
    unit_id: Mapped[int | None] = mapped_column(ForeignKey("product_units.id", ondelete="SET NULL"), nullable=True)
    unit_name: Mapped[str | None] = mapped_column(String(50), nullable=True)
    conversion_factor: Mapped[float] = mapped_column(Numeric(10, 4), default=1.0, nullable=False)
    # Cost of one ordered unit when sold (null = unknown). Used for profit.
    unit_cost: Mapped[float | None] = mapped_column(Numeric(12, 4), nullable=True)
    # How much of this line has been given back by customers (see OrderReturn).
    returned_quantity: Mapped[float] = mapped_column(QTY, default=0, server_default="0", nullable=False)

    order: Mapped["Order"] = relationship("Order", back_populates="items")
    product: Mapped["Product | None"] = relationship("Product", back_populates="order_items")


class OrderReturn(Base, TimestampMixin):
    """Items a customer brought back from a completed sale, and the money given back."""
    __tablename__ = "order_returns"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    org_id: Mapped[int] = mapped_column(ForeignKey("organizations.id"), nullable=False, index=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    refund_amount: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)
    # cash | mpesa | credit_balance (reduces what the customer owes)
    refund_method: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    restocked: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_by_name: Mapped[str | None] = mapped_column(String(100), nullable=True)

    items: Mapped[list["OrderReturnItem"]] = relationship(
        "OrderReturnItem", back_populates="order_return", cascade="all, delete-orphan"
    )


class OrderReturnItem(Base):
    __tablename__ = "order_return_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    return_id: Mapped[int] = mapped_column(ForeignKey("order_returns.id", ondelete="CASCADE"), nullable=False, index=True)
    order_item_id: Mapped[int] = mapped_column(ForeignKey("order_items.id", ondelete="CASCADE"), nullable=False)
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    quantity: Mapped[float] = mapped_column(QTY, nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(12, 2), nullable=False)

    order_return: Mapped["OrderReturn"] = relationship("OrderReturn", back_populates="items")
