import math
import random
import string
from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.audit_log import AuditLog
from app.models.user import UserRole
from app.services import push
from app.models.customer import Customer
from app.models.inventory import TransactionType
from app.models.loyalty import LoyaltySettings, PointsTransaction, PointsTransactionType
from app.models.order import Order, OrderItem, OrderReturn, OrderReturnItem, OrderStatus, PaymentMethod, PaymentStatus
from app.repositories.inventory import InventoryRepository
from app.repositories.order import OrderRepository
from app.repositories.product import ProductRepository
from app.schemas.order import OrderCreate, OrderEdit, OrderReturnCreate, OrderVoid
from app.services.etims import EtimsService


def _generate_order_number(org_prefix: str, today: date, sequence: int) -> str:
    prefix = org_prefix.upper()[:4]
    date_str = today.strftime("%Y%m%d")
    return f"{prefix}-{date_str}-{sequence:05d}"


# Namespace for the per-organisation advisory lock taken while creating orders.
_ORDER_LOCK_NS = 7201
# How far back a till may claim a sale happened (clock drift, long outages).
_MAX_OFFLINE_AGE = timedelta(days=30)
_MAX_CLOCK_SKEW = timedelta(minutes=5)


def effective_sale_time(data: OrderCreate, now: datetime) -> datetime | None:
    """When a till-recorded sale really happened, or None to use the server's clock.

    Only sales already completed at the till may carry their own timestamp, and a
    timestamp from the future or from more than 30 days ago is ignored so a wrong
    device clock cannot rewrite old reports.
    """
    ts = data.client_created_at
    if not data.recorded_at_till or ts is None:
        return None
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    ts = ts.astimezone(timezone.utc)
    if ts > now + _MAX_CLOCK_SKEW or ts < now - _MAX_OFFLINE_AGE:
        return None
    return min(ts, now)


class OrderService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.order_repo = OrderRepository(session)
        self.product_repo = ProductRepository(session)
        self.inventory_repo = InventoryRepository(session)

    async def acquire_order_lock(self, org_id: int) -> None:
        """Serialise order creation per organisation for the current transaction.

        Order numbers are a per-day sequence, and idempotent retries race with the
        original request, so both need one writer at a time per organisation. On
        Postgres this is a transaction-scoped advisory lock (released at commit or
        rollback). Other databases (the SQLite used in tests) skip it.
        """
        bind = self.session.bind
        if bind is not None and bind.dialect.name == "postgresql":
            await self.session.execute(
                text("SELECT pg_advisory_xact_lock(:ns, :org)"),
                {"ns": _ORDER_LOCK_NS, "org": org_id},
            )

    async def _next_order_number(self, org_id: int, org_slug: str, day: date) -> str:
        sequence = await self.order_repo.count_today_for_org(org_id, day) + 1
        # Backdated or voided-and-deleted rows can make count+1 collide with an
        # existing number, so step forward until the number is free.
        while True:
            number = _generate_order_number(org_slug, day, sequence)
            if await self.order_repo.get_by_number(number, org_id) is None:
                return number
            sequence += 1

    async def create_order(
        self,
        org_id: int,
        cashier_id: int,
        cashier_name: str | None,
        branch_id: int | None,
        org_slug: str,
        data: OrderCreate,
    ) -> Order:
        now = datetime.now(timezone.utc)
        sale_time = effective_sale_time(data, now)
        today = (sale_time or now).date()
        order_number = await self._next_order_number(org_id, org_slug, today)
        # A sale already handed to the customer is a fact: never reject it for
        # stock, record it and flag the shortfall for a manager to review.
        accept_as_fact = data.recorded_at_till
        stock_shortfalls: list[dict] = []

        subtotal = 0.0
        tax_amount = 0.0
        order_items = []
        low_hits: list[tuple[str, int | None, float]] = []

        for item_data in data.items:
            item_total = round(
                (item_data.unit_price * item_data.quantity) - item_data.discount_amount, 2
            )
            subtotal += item_total
            line_cost = None

            if item_data.product_id:
                product = await self.product_repo.get(item_data.product_id)
                if product is not None and product.cost is not None:
                    line_cost = round(float(product.cost) * float(item_data.conversion_factor or 1), 4)
                if product and product.track_inventory:
                    inv = await self.inventory_repo.get_by_product_branch(
                        item_data.product_id, branch_id
                    )
                    if inv is None:
                        inv = await self.inventory_repo.get_by_product_branch(
                            item_data.product_id, None
                        )
                    if inv is not None:
                        # Base units to deduct = sold qty × conversion factor
                        base_qty = round(item_data.quantity * item_data.conversion_factor, 3)
                        has_batches = await self.inventory_repo.has_any_batch(
                            item_data.product_id, inv.branch_id
                        )
                        if has_batches:
                            batch_avail = await self.inventory_repo.get_available_batch_quantity(
                                item_data.product_id, inv.branch_id
                            )
                            if batch_avail < base_qty:
                                if not accept_as_fact:
                                    raise HTTPException(
                                        status_code=status.HTTP_400_BAD_REQUEST,
                                        detail=f"Insufficient non-expired stock for '{item_data.product_name}'",
                                    )
                                stock_shortfalls.append({
                                    "product_id": item_data.product_id,
                                    "name": item_data.product_name,
                                    "sold": base_qty,
                                    "available": max(batch_avail, 0),
                                })
                            await self.inventory_repo.deduct_from_batches(
                                item_data.product_id, inv.branch_id, min(base_qty, max(batch_avail, 0))
                            )
                        else:
                            if inv.available_quantity < base_qty:
                                if not accept_as_fact:
                                    raise HTTPException(
                                        status_code=status.HTTP_400_BAD_REQUEST,
                                        detail=f"Insufficient stock for '{item_data.product_name}'",
                                    )
                                stock_shortfalls.append({
                                    "product_id": item_data.product_id,
                                    "name": item_data.product_name,
                                    "sold": base_qty,
                                    "available": max(inv.available_quantity, 0),
                                })
                        from app.models.inventory import TransactionType
                        qty_before = float(inv.quantity)
                        await self.inventory_repo.adjust(
                            inv,
                            -base_qty,
                            TransactionType.SALE,
                            cashier_id,
                            f"Order {order_number}",
                        )
                        # Just dropped to or below the low-stock line: worth a buzz for the owner
                        if qty_before > float(inv.low_stock_threshold) >= float(inv.quantity):
                            low_hits.append((product.name, inv.branch_id, float(inv.quantity)))

            order_items.append(
                OrderItem(
                    product_id=item_data.product_id,
                    product_name=item_data.product_name,
                    product_sku=item_data.product_sku,
                    quantity=item_data.quantity,
                    unit_price=item_data.unit_price,
                    discount_amount=item_data.discount_amount,
                    total=item_total,
                    unit_id=item_data.unit_id,
                    unit_name=item_data.unit_name,
                    conversion_factor=item_data.conversion_factor,
                    unit_cost=line_cost,
                )
            )

        if low_hits and settings.FCM_SERVICE_ACCOUNT_B64:
            try:
                for name, hit_branch, left in low_hits:
                    push.notify(
                        await push.tokens_for(self.session, org_id, roles=(UserRole.ADMIN, UserRole.MANAGER), branch_id=hit_branch),
                        "Running low" if left > 0 else "Out of stock",
                        f"{name}: {left:g} left.",
                        {"route": "/inventory"},
                    )
            except Exception:  # a failed buzz must never fail a sale
                pass

        subtotal = round(subtotal, 2)
        discount_amount = round(data.discount_amount, 2)
        taxable = subtotal - discount_amount
        tax_amount = 0.0
        total = round(taxable, 2)
        amount_paid = round(data.amount_paid, 2)
        change_given = round(max(0.0, amount_paid - total), 2)

        # Credit sales from POS never carry a customer_id — the cashier just
        # types a name/phone, even when picking an existing customer from the
        # autocomplete. Resolve (or create) the Customer here so the debt is
        # actually trackable on the Customers page instead of vanishing into
        # the order's free-text credit_customer_name/phone fields.
        resolved_customer_id = data.customer_id
        if data.payment_method == "credit" and not resolved_customer_id and data.credit_customer_phone:
            existing_customer = await self.session.scalar(
                select(Customer).where(
                    Customer.org_id == org_id,
                    Customer.phone == data.credit_customer_phone,
                )
            )
            if existing_customer:
                resolved_customer_id = existing_customer.id
            else:
                new_customer = Customer(
                    org_id=org_id,
                    name=data.credit_customer_name or "Walk-in customer",
                    phone=data.credit_customer_phone,
                    kra_pin=data.customer_kra_pin,
                )
                self.session.add(new_customer)
                await self.session.flush()
                resolved_customer_id = new_customer.id

        order = Order(
            org_id=org_id,
            branch_id=branch_id if branch_id is not None else data.branch_id,
            order_number=order_number,
            customer_id=resolved_customer_id,
            cashier_id=cashier_id,
            cashier_name=cashier_name,
            status=OrderStatus.COMPLETED,
            payment_method=data.payment_method,
            payment_status=PaymentStatus.PAID,
            subtotal=subtotal,
            tax_amount=tax_amount,
            discount_amount=discount_amount,
            total=total,
            amount_paid=amount_paid,
            change_given=change_given,
            mpesa_ref=data.mpesa_ref,
            mpesa_amount=data.mpesa_amount,
            cash_amount=data.cash_amount,
            credit_customer_name=data.credit_customer_name,
            credit_customer_phone=data.credit_customer_phone,
            customer_kra_pin=data.customer_kra_pin,
            notes=data.notes,
            idempotency_key=data.idempotency_key,
            receipt_ref=data.receipt_ref,
            device_id=data.device_id,
            client_created_at=data.client_created_at,
            is_offline=data.offline,
            stock_mismatch=bool(stock_shortfalls),
            items=order_items,
            **({"created_at": sale_time} if sale_time is not None else {}),
        )
        self.session.add(order)
        await self.session.flush()
        await self.session.refresh(order)

        if stock_shortfalls:
            self.session.add(AuditLog(
                org_id=org_id,
                user_id=cashier_id,
                user_name=cashier_name,
                action="order.stock_mismatch",
                entity_type="order",
                entity_id=order.id,
                entity_name=order.order_number,
                details={"shortfalls": stock_shortfalls, "receipt_ref": data.receipt_ref},
            ))
            await self.session.flush()

        # ── Customer stats + loyalty points ──────────────────────────────
        if resolved_customer_id:
            cust_result = await self.session.execute(
                select(Customer).where(Customer.id == resolved_customer_id)
            )
            customer = cust_result.scalar_one_or_none()
            if customer:
                # Remember the buyer's KRA PIN on the customer so the next invoice can reuse it.
                if data.customer_kra_pin and not customer.kra_pin:
                    customer.kra_pin = data.customer_kra_pin
                # Always update stats regardless of loyalty toggle
                customer.total_spent = float(customer.total_spent) + float(total)
                customer.total_orders = customer.total_orders + 1
                if data.payment_method == "credit":
                    customer.credit_balance = float(customer.credit_balance) + float(total)

                # Points only when loyalty is enabled
                ls_result = await self.session.execute(
                    select(LoyaltySettings).where(LoyaltySettings.org_id == org_id)
                )
                ls = ls_result.scalar_one_or_none()
                if ls and ls.enabled:
                    balance = customer.loyalty_points

                    # Redeem first (if requested)
                    redeemed = int(data.loyalty_points_redeemed or 0)
                    if redeemed > 0:
                        if redeemed > balance:
                            raise HTTPException(status_code=400, detail="Customer does not have enough loyalty points")
                        customer.loyalty_points = balance - redeemed
                        self.session.add(PointsTransaction(
                            org_id=org_id,
                            customer_id=customer.id,
                            order_id=order.id,
                            type=PointsTransactionType.REDEEM,
                            points=-redeemed,
                            balance_before=balance,
                            balance_after=customer.loyalty_points,
                            notes=f"Redeemed for order {order_number}",
                        ))
                        balance = customer.loyalty_points

                    # Earn on net total
                    earned = math.floor(float(total) * float(ls.points_per_kes))
                    if earned > 0:
                        customer.loyalty_points = balance + earned
                        self.session.add(PointsTransaction(
                            org_id=org_id,
                            customer_id=customer.id,
                            order_id=order.id,
                            type=PointsTransactionType.EARN,
                            points=earned,
                            balance_before=balance,
                            balance_after=customer.loyalty_points,
                            notes=f"Earned for order {order_number}",
                        ))

                await self.session.flush()

        # ── eTIMS submission (best-effort, non-blocking) ──────────────────
        try:
            etims = EtimsService(self.session)
            await etims.queue_submission(order, org_slug)
        except Exception:
            pass  # never fail an order because of eTIMS

        return order

    async def void_order(
        self,
        order: Order,
        actor_id: int,
        actor_name: str,
        data: OrderVoid,
    ) -> Order:
        if order.status == OrderStatus.VOIDED:
            raise HTTPException(status_code=400, detail="Order is already voided")

        # Restore inventory for each item
        for item in order.items:
            if item.product_id:
                product = await self.product_repo.get(item.product_id)
                if product and product.track_inventory:
                    inv = await self.inventory_repo.get_by_product_branch(
                        item.product_id, order.branch_id
                    )
                    if inv is None:
                        inv = await self.inventory_repo.get_by_product_branch(
                            item.product_id, None
                        )
                    if inv is not None:
                        await self.inventory_repo.adjust(
                            inv,
                            item.quantity,  # add back
                            TransactionType.RETURN,
                            actor_id,
                            f"Void order {order.order_number}",
                        )

        order.status = OrderStatus.VOIDED
        order.payment_status = PaymentStatus.REFUNDED
        order.voided_by = actor_id
        order.voided_at = datetime.now(timezone.utc)
        order.void_reason = data.reason

        audit = AuditLog(
            org_id=order.org_id,
            user_id=actor_id,
            user_name=actor_name,
            action="order.voided",
            entity_type="order",
            entity_id=order.id,
            entity_name=order.order_number,
            details={
                "reason": data.reason,
                "total": float(order.total),
                "payment_method": order.payment_method.value,
                "items": [
                    {"name": i.product_name, "qty": i.quantity, "price": float(i.unit_price)}
                    for i in order.items
                ],
            },
        )
        self.session.add(audit)
        await self.session.flush()
        return order

    async def return_items(
        self,
        order: Order,
        actor_id: int,
        actor_name: str,
        data: OrderReturnCreate,
    ) -> OrderReturn:
        """Take back some (or all) items from a completed sale: restock and refund."""
        if order.status != OrderStatus.COMPLETED:
            raise HTTPException(status_code=400, detail="Only completed sales can have returns")
        if not data.items:
            raise HTTPException(status_code=400, detail="Pick at least one item to return")

        by_id = {i.id: i for i in order.items}
        refund = 0.0
        lines: list[tuple[OrderItem, float, float]] = []
        for line in data.items:
            item = by_id.get(line.order_item_id)
            if item is None:
                raise HTTPException(status_code=400, detail="Item is not part of this sale")
            qty = float(line.quantity)
            if qty <= 0:
                continue
            left = round(float(item.quantity) - float(item.returned_quantity or 0), 3)
            if qty > left + 1e-9:
                raise HTTPException(
                    status_code=400,
                    detail=f"Only {left:g} of {item.product_name} can still be returned",
                )
            # item.total is what the customer actually paid for the line (after discount)
            amount = float(item.total) * qty / float(item.quantity)
            # Order-level discounts (cart %, points, promotions) are shared across the lines
            if float(order.subtotal or 0) > 0:
                amount *= float(order.total) / float(order.subtotal)
            amount = round(amount, 2)
            refund += amount
            lines.append((item, qty, amount))
        if not lines:
            raise HTTPException(status_code=400, detail="Pick at least one item to return")
        refund = round(refund, 2)

        method = data.refund_method or (
            "credit_balance" if order.payment_method == PaymentMethod.CREDIT else "cash"
        )
        if method not in ("cash", "mpesa", "credit_balance"):
            raise HTTPException(status_code=400, detail="Unknown refund method")

        ret = OrderReturn(
            org_id=order.org_id,
            order_id=order.id,
            refund_amount=refund,
            refund_method=method,
            reason=data.reason,
            restocked=data.restock,
            created_by=actor_id,
            created_by_name=actor_name,
        )
        for item, qty, amount in lines:
            ret.items.append(
                OrderReturnItem(
                    order_item_id=item.id, product_name=item.product_name, quantity=qty, amount=amount
                )
            )
            item.returned_quantity = round(float(item.returned_quantity or 0) + qty, 3)
            if data.restock and item.product_id:
                product = await self.product_repo.get(item.product_id)
                if product and product.track_inventory:
                    inv = await self.inventory_repo.get_by_product_branch(item.product_id, order.branch_id)
                    if inv is None:
                        inv = await self.inventory_repo.get_by_product_branch(item.product_id, None)
                    if inv is not None:
                        # returned_quantity is in the sold unit; stock is in base units
                        base_qty = qty * float(item.conversion_factor or 1)
                        await self.inventory_repo.adjust(
                            inv, base_qty, TransactionType.RETURN, actor_id,
                            f"Return on {order.order_number}",
                        )

        if method == "credit_balance" and order.customer_id:
            customer = await self.session.get(Customer, order.customer_id)
            if customer is not None:
                customer.credit_balance = max(0, float(customer.credit_balance) - refund)

        if all(float(i.returned_quantity or 0) >= float(i.quantity) - 1e-9 for i in order.items):
            order.status = OrderStatus.REFUNDED
            order.payment_status = PaymentStatus.REFUNDED

        self.session.add(ret)
        self.session.add(
            AuditLog(
                org_id=order.org_id,
                user_id=actor_id,
                user_name=actor_name,
                action="order.returned",
                entity_type="order",
                entity_id=order.id,
                entity_name=order.order_number,
                details={
                    "refund": refund,
                    "method": method,
                    "reason": data.reason,
                    "restocked": data.restock,
                    "items": [{"name": i.product_name, "qty": q} for i, q, _ in lines],
                },
            )
        )
        await self.session.flush()
        return ret

    async def edit_order(
        self,
        order: Order,
        actor_id: int,
        actor_name: str,
        data: OrderEdit,
    ) -> Order:
        if order.status == OrderStatus.VOIDED:
            raise HTTPException(status_code=400, detail="Cannot edit a voided order")

        # Build lookup of existing items by product_id
        old_items = {i.product_id: i for i in order.items if i.product_id}
        new_items = {i.product_id: i for i in data.items if i.product_id}

        # Restore inventory for items removed or reduced
        for pid, old in old_items.items():
            new = new_items.get(pid)
            delta = old.quantity - (new.quantity if new else 0)
            if delta > 0:
                product = await self.product_repo.get(pid)
                if product and product.track_inventory:
                    inv = await self.inventory_repo.get_by_product_branch(pid, order.branch_id)
                    if inv is None:
                        inv = await self.inventory_repo.get_by_product_branch(pid, None)
                    if inv is not None:
                        await self.inventory_repo.adjust(
                            inv, delta, TransactionType.RETURN, actor_id,
                            f"Edit order {order.order_number} — item reduced",
                        )

        # Deduct inventory for items added or increased
        for pid, new in new_items.items():
            old = old_items.get(pid)
            delta = new.quantity - (old.quantity if old else 0)
            if delta > 0:
                product = await self.product_repo.get(pid)
                if product and product.track_inventory:
                    inv = await self.inventory_repo.get_by_product_branch(pid, order.branch_id)
                    if inv is None:
                        inv = await self.inventory_repo.get_by_product_branch(pid, None)
                    if inv is not None:
                        if inv.available_quantity < delta:
                            raise HTTPException(
                                status_code=400,
                                detail=f"Insufficient stock for '{new.product_name}'",
                            )
                        await self.inventory_repo.adjust(
                            inv, -delta, TransactionType.SALE, actor_id,
                            f"Edit order {order.order_number} — item added/increased",
                        )

        # Save snapshot for audit
        old_snapshot = {
            "total": float(order.total),
            "items": [
                {"name": i.product_name, "qty": i.quantity, "price": float(i.unit_price)}
                for i in order.items
            ],
        }

        # Replace order items
        for item in list(order.items):
            await self.session.delete(item)
        await self.session.flush()

        subtotal = 0.0
        new_order_items = []
        for item_data in data.items:
            item_total = round(
                (item_data.unit_price * item_data.quantity) - item_data.discount_amount, 2
            )
            subtotal += item_total
            edit_product = await self.product_repo.get(item_data.product_id) if item_data.product_id else None
            new_order_items.append(OrderItem(
                order_id=order.id,
                product_id=item_data.product_id,
                product_name=item_data.product_name,
                product_sku=item_data.product_sku,
                quantity=item_data.quantity,
                unit_price=item_data.unit_price,
                discount_amount=item_data.discount_amount,
                total=item_total,
                unit_cost=round(float(edit_product.cost), 4) if edit_product is not None and edit_product.cost is not None else None,
            ))
            self.session.add(new_order_items[-1])

        subtotal = round(subtotal, 2)
        discount_amount = round(data.discount_amount, 2)
        total = round(subtotal - discount_amount, 2)

        order.subtotal = subtotal
        order.discount_amount = discount_amount
        order.total = total
        order.notes = data.notes if data.notes is not None else order.notes
        order.edited_by = actor_id
        order.edited_at = datetime.now(timezone.utc)

        audit = AuditLog(
            org_id=order.org_id,
            user_id=actor_id,
            user_name=actor_name,
            action="order.edited",
            entity_type="order",
            entity_id=order.id,
            entity_name=order.order_number,
            details={
                "before": old_snapshot,
                "after": {
                    "total": total,
                    "items": [
                        {"name": i.product_name, "qty": i.quantity, "price": float(i.unit_price)}
                        for i in new_order_items
                    ],
                },
            },
        )
        self.session.add(audit)
        await self.session.flush()
        return order
