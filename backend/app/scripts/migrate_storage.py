"""Copy uploaded images from the current object store to a new S3 bucket (e.g. Contabo)
and rewrite the stored URLs. Safe to re-run: copies only what's missing, rewrites only
rows that still point at the old location and whose object exists in the target.

Source = the app's current settings (S3_*/MINIO_*). Target comes from env:

    TARGET_ENDPOINT=eu2.contabostorage.com TARGET_REGION=eu2 TARGET_SECURE=true \
    TARGET_ACCESS_KEY=... TARGET_SECRET_KEY=... TARGET_BUCKET=fazistore-media \
    TARGET_PUBLIC_BASE=https://eu2.contabostorage.com/<tenant>:fazistore-media \
    docker compose exec -e TARGET_ENDPOINT -e ... api python -m app.scripts.migrate_storage [--apply]

Without --apply it only reports what it would do.
"""
import asyncio
import io
import os
import sys

from minio import Minio
from sqlalchemy import text

from app.core.database import engine
from app.core.storage import _strip_scheme, get_client
from app.core.config import settings

COLUMNS = [("products", "image_url"), ("categories", "image_url"), ("users", "photo_url")]


def _target() -> tuple[Minio, str, str]:
    need = ["TARGET_ENDPOINT", "TARGET_ACCESS_KEY", "TARGET_SECRET_KEY", "TARGET_BUCKET", "TARGET_PUBLIC_BASE"]
    missing = [k for k in need if not os.environ.get(k)]
    if missing:
        sys.exit(f"missing env: {', '.join(missing)}")
    client = Minio(
        _strip_scheme(os.environ["TARGET_ENDPOINT"]),
        access_key=os.environ["TARGET_ACCESS_KEY"],
        secret_key=os.environ["TARGET_SECRET_KEY"],
        secure=os.environ.get("TARGET_SECURE", "true").lower() == "true",
        region=os.environ.get("TARGET_REGION") or None,
    )
    return client, os.environ["TARGET_BUCKET"], os.environ["TARGET_PUBLIC_BASE"].rstrip("/")


def copy_objects(apply: bool) -> set[str]:
    src, src_bucket = get_client(), settings.S3_BUCKET_NAME
    dst, dst_bucket, _ = _target()
    have = {o.object_name for o in dst.list_objects(dst_bucket)}
    names = [o.object_name for o in src.list_objects(src_bucket)]
    todo = [n for n in names if n not in have]
    print(f"source objects: {len(names)}, already in target: {len(names) - len(todo)}, to copy: {len(todo)}")
    for n in todo:
        if not apply:
            continue
        resp = src.get_object(src_bucket, n)
        try:
            data = resp.read()
            ctype = resp.headers.get("Content-Type", "application/octet-stream")
        finally:
            resp.close()
            resp.release_conn()
        dst.put_object(dst_bucket, n, io.BytesIO(data), length=len(data), content_type=ctype)
        print(f"  copied {n} ({len(data)} bytes)")
    return have | (set(todo) if apply else set())


async def rewrite_urls(available: set[str], base: str, apply: bool) -> None:
    async with engine.begin() as conn:
        for table, col in COLUMNS:
            rows = (await conn.execute(
                text(f"SELECT id, {col} FROM {table} WHERE {col} IS NOT NULL AND {col} <> '' AND {col} NOT LIKE :new"),
                {"new": base + "/%"},
            )).all()
            changed = skipped = 0
            for rid, url in rows:
                name = url.rsplit("/", 1)[-1]
                if name not in available:
                    skipped += 1
                    continue
                changed += 1
                if apply:
                    await conn.execute(text(f"UPDATE {table} SET {col} = :u WHERE id = :i"),
                                       {"u": f"{base}/{name}", "i": rid})
            print(f"{table}.{col}: {'rewrote' if apply else 'would rewrite'} {changed}, left {skipped} (object not in target)")


async def main() -> None:
    apply = "--apply" in sys.argv
    print("MODE:", "APPLY" if apply else "DRY RUN (add --apply to do it)")
    _, _, base = _target()
    available = copy_objects(apply)
    await rewrite_urls(available, base, apply)


if __name__ == "__main__":
    asyncio.run(main())
