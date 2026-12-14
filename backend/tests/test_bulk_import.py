"""POST /products/bulk used to crash (500) because variant_options was passed to Product()."""
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.api.v1.products import bulk_create_products
from app.core.database import Base
from app.models.audit_log import AuditLog
from app.models.branch import Branch
from app.models.catalog_change import CatalogChange
from app.models.category import Category
from app.models.organization import Organization
from app.models.product import Product, ProductUnit
from app.models.user import User, UserRole
from app.schemas.product import ProductBulkCreate


@pytest_asyncio.fixture
async def db():
    engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all, tables=[
            Organization.__table__, Branch.__table__, User.__table__, Category.__table__,
            Product.__table__, ProductUnit.__table__, AuditLog.__table__, CatalogChange.__table__,
        ])
    maker = async_sessionmaker(engine, expire_on_commit=False)
    async with maker() as s:
        org = Organization(name="Acme", slug="acme")
        s.add(org)
        await s.flush()
        admin = User(org_id=org.id, name="Admin", pin_hash="x", role=UserRole.ADMIN, is_active=True)
        s.add(admin)
        await s.commit()
        yield s, admin
    await engine.dispose()


@pytest.mark.asyncio
async def test_bulk_import_creates_products_and_logs_once(db):
    s, admin = db
    rows = [ProductBulkCreate(name="Oxford Shoes", price=4500), ProductBulkCreate(name="Loafers", price=3800)]
    res = await bulk_create_products(rows, s, admin)
    await s.commit()
    assert res == {"created": 2}
    assert len((await s.execute(select(Product))).scalars().all()) == 2
    logs = (await s.execute(select(AuditLog))).scalars().all()
    assert [l.action for l in logs] == ["product.bulk_imported"]
