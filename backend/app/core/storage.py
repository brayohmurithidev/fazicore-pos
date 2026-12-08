import io
import logging
import uuid
from pathlib import Path

from minio import Minio
from minio.error import S3Error

from app.core.config import settings

log = logging.getLogger(__name__)

_client: Minio | None = None
_bucket_ready: bool = False


def _strip_scheme(endpoint: str) -> str:
    # Minio() only accepts host:port — strip any http(s):// prefix if misconfigured
    for prefix in ("https://", "http://"):
        if endpoint.startswith(prefix):
            endpoint = endpoint[len(prefix):]
    return endpoint.rstrip("/")


def get_client() -> Minio:
    global _client
    if _client is None:
        _client = Minio(
            _strip_scheme(settings.S3_ENDPOINT),
            access_key=settings.S3_ACCESS_KEY,
            secret_key=settings.S3_SECRET_KEY,
            secure=settings.S3_SECURE,
            region=settings.S3_REGION or None,
        )
    return _client


def _ensure_bucket() -> None:
    """Idempotent bucket setup. Retries on each upload until successful."""
    global _bucket_ready
    if _bucket_ready:
        return
    client = get_client()
    try:
        if not client.bucket_exists(settings.S3_BUCKET_NAME):
            client.make_bucket(settings.S3_BUCKET_NAME)
            _set_public_read(client)
        _bucket_ready = True
    except Exception as exc:
        log.warning("Storage bucket setup failed (will retry): %s", exc)
        raise


def _set_public_read(client: Minio) -> None:
    """Best effort: some S3 providers manage public access in their own panel."""
    policy = (
        '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},'
        '"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::%s/*"]}]}' % settings.S3_BUCKET_NAME
    )
    try:
        client.set_bucket_policy(settings.S3_BUCKET_NAME, policy)
    except Exception as exc:
        log.warning("Could not set public-read policy (set it in the provider panel): %s", exc)


def upload_file(file_data: bytes, filename: str, content_type: str) -> str:
    _ensure_bucket()
    client = get_client()
    ext = Path(filename).suffix
    object_name = f"{uuid.uuid4()}{ext}"
    client.put_object(
        settings.S3_BUCKET_NAME,
        object_name,
        io.BytesIO(file_data),
        length=len(file_data),
        content_type=content_type,
    )
    return object_name


def get_file_url(object_name: str) -> str:
    if settings.MEDIA_PUBLIC_BASE_URL:
        return f"{settings.MEDIA_PUBLIC_BASE_URL.rstrip('/')}/{object_name}"
    scheme = "https" if settings.S3_SECURE else "http"
    public = settings.S3_PUBLIC_ENDPOINT or settings.S3_ENDPOINT
    return f"{scheme}://{public}/{settings.S3_BUCKET_NAME}/{object_name}"


def delete_file(object_name: str) -> None:
    try:
        client = get_client()
        client.remove_object(settings.S3_BUCKET_NAME, object_name)
    except Exception as exc:
        log.warning("Storage delete failed for %s: %s", object_name, exc)
