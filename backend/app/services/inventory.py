from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.inventory import Inventory, TransactionType
from app.models.product import Product
from app.repositories.inventory import InventoryRepository


class InventoryService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.inventory_repo = InventoryRepository(session)

    async def adjust(
        self,
        product_id: int,
        branch_id: int | None,
        qty_change: float,
        type: TransactionType,
        performed_by: int,
        notes: str | None,
    ) -> Inventory:
        product = await self.session.get(Product, product_id)

        # Safety net: if no branch was given but the org has branches, anchor the
        # stock to the oldest active branch instead of a NULL branch (which would
        # leave the product showing zero stock in every branch). Covers admins
        # (no assigned branch) creating/importing products in a multi-branch shop.
        if branch_id is None and product is not None:
            from app.models.branch import Branch
            oldest_branch_id = await self.session.scalar(
                select(Branch.id)
                .where(Branch.org_id == product.org_id, Branch.is_active == True)
                .order_by(Branch.id.asc())
                .limit(1)
            )
            if oldest_branch_id is not None:
                branch_id = oldest_branch_id

        inv = await self.inventory_repo.get_by_product_branch(product_id, branch_id)
        if inv is None:
            # Seed the per-row threshold from the product's reorder level so the
            # internal duplicate doesn't drift from the user-set min_stock.
            inv = Inventory(
                product_id=product_id,
                branch_id=branch_id,
                quantity=0,
                reserved_quantity=0,
                low_stock_threshold=(product.min_stock if product and product.min_stock is not None else 10),
            )
            self.session.add(inv)
            await self.session.flush()
            await self.session.refresh(inv)

        if qty_change < 0 and inv.available_quantity < abs(qty_change):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Insufficient stock for this adjustment",
            )

        return await self.inventory_repo.adjust(inv, qty_change, type, performed_by, notes)

    async def transfer(
        self,
        org_id: int,
        from_branch_id: int,
        to_branch_id: int,
        product_id: int,
        qty: float,
        performed_by: int,
    ) -> None:
        from_inv = await self.inventory_repo.get_by_product_branch(product_id, from_branch_id)
        if from_inv is None or from_inv.available_quantity < qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Insufficient stock in source branch",
            )

        to_inv = await self.inventory_repo.get_by_product_branch(product_id, to_branch_id)
        if to_inv is None:
            product = await self.session.get(Product, product_id)
            to_inv = Inventory(
                product_id=product_id,
                branch_id=to_branch_id,
                quantity=0,
                reserved_quantity=0,
                low_stock_threshold=(product.min_stock if product and product.min_stock is not None else 10),
            )
            self.session.add(to_inv)
            await self.session.flush()
            await self.session.refresh(to_inv)

        notes = f"Transfer from branch {from_branch_id} to branch {to_branch_id}"
        await self.inventory_repo.adjust(
            from_inv, -qty, TransactionType.TRANSFER, performed_by, notes
        )
        await self.inventory_repo.adjust(
            to_inv, qty, TransactionType.TRANSFER, performed_by, notes
        )
