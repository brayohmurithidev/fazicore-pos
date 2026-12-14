"""Issuer tool. Run on Fazilabs' own computer; the private key is never put on a server.

  python -m app.scripts.licence keygen
  python -m app.scripts.licence issue --key-file priv.txt --business "Mama Njeri Shop" \\
      --request <code from the customer's device> --months 12 --id FZ-0001
  python -m app.scripts.licence reset --key-file priv.txt --request <FZR code the owner shows you>
  python -m app.scripts.licence verify --public <pub> --licence <activation code>
"""
import argparse
import sys
from datetime import date

from app.licensing import LicenceError, generate_keypair, issue, make_reset_code, read_request_code, verify


def _add_months(d: date, months: int) -> date:
    y, m = divmod(d.month - 1 + months, 12)
    y, m = d.year + y, m + 1
    last = [31, 29 if y % 4 == 0 and (y % 100 or y % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    return date(y, m, min(d.day, last))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="licence")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("keygen")
    i = sub.add_parser("issue")
    i.add_argument("--key-file", required=True)
    i.add_argument("--business", required=True)
    i.add_argument("--request", required=True)
    i.add_argument("--months", type=int, default=12)
    i.add_argument("--id", required=True)
    r = sub.add_parser("reset")
    r.add_argument("--key-file", required=True)
    r.add_argument("--request", required=True)
    v = sub.add_parser("verify")
    v.add_argument("--public", required=True)
    v.add_argument("--licence", required=True)
    a = ap.parse_args(argv)

    if a.cmd == "keygen":
        priv, pub = generate_keypair()
        print(f"PRIVATE (keep secret, never share or commit): {priv}")
        print(f"PUBLIC (goes into the app): {pub}")
    elif a.cmd == "issue":
        req = read_request_code(a.request)
        priv = open(a.key_file).read().strip()
        print(issue(priv, business=a.business, fingerprint=req["fp"], platform=req["platform"],
                    updates_until=_add_months(date.today(), a.months), licence_id=a.id))
    elif a.cmd == "reset":
        print(make_reset_code(open(a.key_file).read().strip(), a.request))
    else:
        try:
            lic = verify(a.public, a.licence)
        except LicenceError as e:
            print(f"INVALID: {e}")
            return 1
        print(f"OK: {lic.business} · {lic.platform} · updates until {lic.updates_until}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
