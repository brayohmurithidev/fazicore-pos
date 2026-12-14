from functools import lru_cache
from typing import Annotated

from pydantic import AliasChoices, AnyHttpUrl, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Push notifications: the Firebase service-account JSON, base64 encoded (`base64 -w0 file.json`). Empty = push off.
    FCM_SERVICE_ACCOUNT_B64: str = ""

    APP_ENV: str = "development"
    SECRET_KEY: str = "dev-secret-key-change-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    ADMIN_TOKEN_EXPIRE_HOURS: int = 12

    # Superuser URL — used only by Alembic migrations (bypasses RLS intentionally).
    DATABASE_URL: str = "postgresql+asyncpg://fazipos:fazipos_secret@localhost:5432/fazipos"
    # Restricted app-user URL — no BYPASSRLS, no superuser. RLS policies apply.
    # Falls back to DATABASE_URL when not set (e.g. local dev before migration runs).
    DATABASE_URL_APP: str | None = None

    @property
    def app_database_url(self) -> str:
        return self.DATABASE_URL_APP or self.DATABASE_URL

    REDIS_URL: str = "redis://localhost:6379/0"

    # Object storage (any S3-compatible provider: Contabo, MinIO, ...).
    # Legacy MINIO_* env names still work as fallbacks.
    S3_ENDPOINT: str = Field("localhost:9002", validation_alias=AliasChoices("S3_ENDPOINT", "MINIO_ENDPOINT"))
    # Browser-reachable host for object links; falls back to S3_ENDPOINT.
    S3_PUBLIC_ENDPOINT: str = Field("", validation_alias=AliasChoices("S3_PUBLIC_ENDPOINT", "MINIO_PUBLIC_ENDPOINT"))
    S3_ACCESS_KEY: str = Field("minioadmin", validation_alias=AliasChoices("S3_ACCESS_KEY", "MINIO_ACCESS_KEY"))
    S3_SECRET_KEY: str = Field("minioadmin123", validation_alias=AliasChoices("S3_SECRET_KEY", "MINIO_SECRET_KEY"))
    S3_BUCKET_NAME: str = Field("fazipos", validation_alias=AliasChoices("S3_BUCKET_NAME", "MINIO_BUCKET_NAME"))
    S3_SECURE: bool = Field(False, validation_alias=AliasChoices("S3_SECURE", "MINIO_SECURE"))
    S3_REGION: str = Field("", validation_alias=AliasChoices("S3_REGION", "MINIO_REGION"))  # Contabo: eu2
    # Full public base for object URLs (no trailing slash), e.g. Contabo:
    # https://eu2.contabostorage.com/<tenant_id>:<bucket>. Falls back to endpoint + bucket.
    MEDIA_PUBLIC_BASE_URL: str = ""

    CORS_ORIGINS: list[str] = ["http://localhost:5173", "http://localhost:3000"]

    BUSINESS_NAME: str = "Fazi POS"
    CURRENCY: str = "USD"
    TAX_RATE: float = 0.08

    # Platform-level M-Pesa credentials used to collect subscription payments.
    # Leave unset to disable the self-serve upgrade flow (users see "Contact sales").
    MPESA_PLATFORM_SHORTCODE: str | None = None
    MPESA_PLATFORM_CONSUMER_KEY: str | None = None
    MPESA_PLATFORM_CONSUMER_SECRET: str | None = None
    MPESA_PLATFORM_PASSKEY: str | None = None
    MPESA_PLATFORM_ENV: str = "sandbox"  # "sandbox" or "production"
    # Public base URL used for M-Pesa callback URLs (no trailing slash).
    # Must be reachable by Safaricom — set this in production/staging.
    # Falls back to the request's base_url when unset (fine only if the API is public).
    MPESA_CALLBACK_BASE_URL: str | None = None
    # Appended as `?ck=` on platform-initiated STK callbacks (subscription
    # upgrade / payment reminder) — these don't go through a tenant's own
    # MpesaCredentials row, so they need their own shared secret to pass the
    # callback-key check in app/api/v1/hooks.py. Required for those flows to
    # work at all once a callback key is enforced.
    MPESA_PLATFORM_CALLBACK_KEY: str | None = None

    # SMTP — leave SMTP_HOST blank to disable email (safe for local dev)
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_TLS: bool = True
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = "noreply@fazilabs.com"
    SMTP_FROM_NAME: str = "Fazi POS"

    # Public URL of the POS web app (sent in welcome emails)
    WEBAPP_URL: str = "https://fazistore.fazilabs.com"

    # Central billing system webhook
    BILLING_ONBOARD_URL: str = ""
    BILLING_WEBHOOK_SECRET: str = ""

    # Paystack webhook secret (from Paystack dashboard → Webhooks)
    PAYSTACK_WEBHOOK_SECRET: str = ""

    # Fazilabs' OWN Paystack account, used to charge shops for Fazistore plans.
    # Separate from the per-shop credentials in the paystack table (merchant lane).
    PAYSTACK_PLATFORM_SECRET_KEY: str = ""

    # Sentry error tracking — leave blank to disable (safe for local dev).
    # Self-serve signup
    SIGNUP_ENABLED: bool = True
    SIGNUP_TRIAL_PLAN_SLUG: str = "starter"
    SIGNUP_MAX_TRIALS_PER_DEVICE: int = 2
    # Trial runs from the first sale; if no sale in this many days it starts anyway.
    TRIAL_IDLE_DAYS: int = 14
    FREE_PLAN_SLUG: str = "free"

    SMS_PROVIDER: str = "console"
    ADVANTA_API_KEY: str = ""
    ADVANTA_PARTNER_ID: str = ""
    ADVANTA_SENDER_ID: str = ""
    ADVANTA_BASE_URL: str = ""

    SENTRY_DSN: str = ""

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors(cls, v: str | list) -> list:
        if isinstance(v, str):
            import json
            return json.loads(v)
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
