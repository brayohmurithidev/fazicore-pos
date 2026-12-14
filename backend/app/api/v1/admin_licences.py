"""Records of one-time (offline edition) licences. Signing happens on the owner's machine with
`python -m app.scripts.licence issue`; paste the result here to keep the record."""
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.admin import _log, require_admin
from app.core.database import get_session
from app.licensing import LicenceError, peek
from app.models.offline_licence import OfflineLicence
from app.models.platform_admin import PlatformAdmin

router = APIRouter(prefix="/admin/licences", tags=["admin"])


class LicenceIn(BaseModel):
    licence: str
    contact_name: str | None = None
    contact_phone: str | None = None
    request_code: str | None = None
    price: Decimal | None = None
    notes: str | None = None


class LicenceUpdate(BaseModel):
    contact_name: str | None = None
    contact_phone: str | None = None
    price: Decimal | None = None
    notes: str | None = None
    status: str | None = None  # active | revoked
    updates_until: date | None = None  # after a renewal licence is issued


class LicenceOut(BaseModel):
    id: int
    licence_id: str
    business: str
    contact_name: str | None
    contact_phone: str | None
    platform: str
    fingerprint: str | None
    request_code: str | None
    licence: str
    price: Decimal | None
    issued_on: date | None
    updates_until: date | None
    status: str
    notes: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


@router.get("", response_model=list[LicenceOut])
async def list_licences(
    session: AsyncSession = Depends(get_session), _: PlatformAdmin = Depends(require_admin),
) -> list[OfflineLicence]:
    rows = await session.execute(select(OfflineLicence).order_by(OfflineLicence.created_at.desc()))
    return list(rows.scalars().all())


@router.post("", response_model=LicenceOut, status_code=status.HTTP_201_CREATED)
async def add_licence(
    data: LicenceIn, session: AsyncSession = Depends(get_session), admin: PlatformAdmin = Depends(require_admin),
) -> OfflineLicence:
    try:
        lic = peek(data.licence)
    except LicenceError:
        raise HTTPException(status_code=400, detail="That does not look like a licence. Paste the whole text.")
    exists = await session.scalar(select(OfflineLicence.id).where(OfflineLicence.licence_id == lic.id))
    if exists:
        raise HTTPException(status_code=409, detail="This licence is already recorded")
    row = OfflineLicence(
        licence_id=lic.id, business=lic.business, platform=lic.platform, fingerprint=lic.fingerprint,
        licence=data.licence.strip(), issued_on=lic.issued, updates_until=lic.updates_until,
        contact_name=data.contact_name, contact_phone=data.contact_phone,
        request_code=(data.request_code or "").strip() or None, price=data.price, notes=data.notes,
    )
    session.add(row)
    await _log(session, admin, None, "licence.record", f"{row.business} ({row.licence_id})")
    await session.commit()
    await session.refresh(row)
    return row


@router.patch("/{licence_pk}", response_model=LicenceOut)
async def update_licence(
    licence_pk: int, data: LicenceUpdate,
    session: AsyncSession = Depends(get_session), admin: PlatformAdmin = Depends(require_admin),
) -> OfflineLicence:
    row = await session.get(OfflineLicence, licence_pk)
    if not row:
        raise HTTPException(status_code=404, detail="Licence not found")
    changes = data.model_dump(exclude_unset=True)
    if "status" in changes and changes["status"] not in ("active", "revoked"):
        raise HTTPException(status_code=400, detail="Status must be active or revoked")
    for k, v in changes.items():
        setattr(row, k, v)
    await _log(session, admin, None, "licence.update", f"{row.business}: " + ", ".join(changes))
    await session.commit()
    await session.refresh(row)
    return row
