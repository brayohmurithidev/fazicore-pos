"""URL rewrite step of the storage migration script."""
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import StaticPool

from app.scripts import migrate_storage as ms

BASE = "https://eu2.contabostorage.com/tenant:fazistore-media"


@pytest.mark.parametrize("apply", [False, True])
async def test_rewrite(monkeypatch, apply):
    eng = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    async with eng.begin() as c:
        for t, col in ms.COLUMNS:
            await c.execute(text(f"CREATE TABLE {t} (id INTEGER PRIMARY KEY, {col} TEXT)"))
        await c.execute(text("INSERT INTO products VALUES (1,'https://api.x/fazipos/a.png'),(2,'https://api.x/fazipos/missing.png'),(3,NULL),(4,:n)"),
                        {"n": BASE + "/done.png"})
    monkeypatch.setattr(ms, "engine", eng)
    await ms.rewrite_urls({"a.png", "done.png"}, BASE, apply)
    async with eng.connect() as c:
        rows = dict((await c.execute(text("SELECT id, image_url FROM products"))).all())
    assert rows[1] == (f"{BASE}/a.png" if apply else "https://api.x/fazipos/a.png")
    assert rows[2] == "https://api.x/fazipos/missing.png"
    assert rows[4] == BASE + "/done.png"
    await eng.dispose()
