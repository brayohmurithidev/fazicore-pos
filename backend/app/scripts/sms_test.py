"""Send one test SMS with the configured provider.

    docker compose exec api python -m app.scripts.sms_test 0712345678 "Hello from Fazistore"
"""
import asyncio
import sys

from app.core.config import settings
from app.services.sms import send_sms


async def main() -> int:
    if len(sys.argv) < 2:
        print("usage: python -m app.scripts.sms_test <phone> [message]")
        return 2
    msg = sys.argv[2] if len(sys.argv) > 2 else "Fazistore SMS test"
    r = await send_sms(sys.argv[1], msg)
    print(f"provider={settings.SMS_PROVIDER} ok={r.ok} id={r.message_id} code={r.error_code} error={r.error} retryable={r.retryable}")
    return 0 if r.ok else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
