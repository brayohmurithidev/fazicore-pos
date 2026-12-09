"""Permanently remove an organization and everything that belongs to it.

The ORM only knows a couple of relationships on Organization, so
`session.delete(org)` tries to detach branches and users (setting org_id to
NULL) instead of deleting them. Nearly every table references the organization,
some directly (an org_id column) and some through a parent (order items belong
to an order, which belongs to the organization). This walks the schema, so a
table added later is covered without touching this file.
"""
from sqlalchemy import Table, delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

import app.models  # noqa: F401  (registers every table on Base.metadata)
from app.core.database import Base

_ORG_TABLE = "organizations"


def _org_column(table: Table):
    for name in ("org_id", "organization_id"):
        col = table.c.get(name)
        if col is not None and any(fk.column.table.name == _ORG_TABLE for fk in col.foreign_keys):
            return col
    return None


def _scope(table: Table, org_id: int, memo: dict, busy: set) -> ColumnElement | None:
    """Condition selecting this table's rows that belong to the organization, or None."""
    if table.name in memo:
        return memo[table.name]
    if table.name == _ORG_TABLE:
        memo[table.name] = table.c.id == org_id
        return memo[table.name]
    col = _org_column(table)
    if col is not None:
        memo[table.name] = col == org_id
        return memo[table.name]
    if table.name in busy:
        return None
    busy.add(table.name)
    parts = []
    for fk in table.foreign_keys:
        parent = fk.column.table
        if parent is table:
            continue
        cond = _scope(parent, org_id, memo, busy)
        if cond is not None:
            parts.append(fk.parent.in_(select(fk.column).where(cond)))
    busy.discard(table.name)
    memo[table.name] = or_(*parts) if parts else None
    return memo[table.name]


async def purge_organization(session: AsyncSession, org_id: int, skip: frozenset[str] = frozenset()) -> None:
    memo: dict = {}
    # The platform's own audit trail outlives the organization: keep the rows, unlink them.
    audit = Base.metadata.tables["platform_audit_logs"]
    await session.execute(update(audit).where(audit.c.org_id == org_id).values(org_id=None))
    # Children first: sorted_tables lists parents before the tables that point at them.
    for table in reversed(Base.metadata.sorted_tables):
        if table.name == "platform_audit_logs" or table.name in skip:
            continue
        cond = _scope(table, org_id, memo, set())
        if cond is not None:
            await session.execute(delete(table).where(cond))
