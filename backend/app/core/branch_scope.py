"""Which branch(es) a signed-in user may see.

Admins, and managers who are not tied to a branch (head managers), see the
whole business and may narrow to one branch by asking for it. Everyone else
(branch managers, stock keepers, cashiers) only ever sees their own branch,
whatever they ask for.
"""
from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.branch import Branch
from app.models.user import User, UserRole


def sees_all_branches(user: User) -> bool:
    return user.role == UserRole.ADMIN or (user.role == UserRole.MANAGER and user.branch_id is None)


def scoped_branch(user: User, requested: int | None) -> int | None:
    """The branch to filter by; None means every branch."""
    return requested if sees_all_branches(user) else user.branch_id


async def is_multi_branch(session: AsyncSession, org_id: int) -> bool:
    n = await session.scalar(
        select(func.count(Branch.id)).where(Branch.org_id == org_id, Branch.is_active == True)  # noqa: E712
    )
    return (n or 0) > 1


async def seat_count(session: AsyncSession, org_id: int, extra_branch_id: int | None = None) -> int:
    """Staff that use up a plan slot: active people, except those at a closed branch.

    `extra_branch_id` pretends that branch is open (used to check a reopen)."""
    open_branch = Branch.is_active == True  # noqa: E712
    if extra_branch_id is not None:
        open_branch = or_(open_branch, Branch.id == extra_branch_id)
    return await session.scalar(
        select(func.count(User.id))
        .select_from(User)
        .outerjoin(Branch, User.branch_id == Branch.id)
        .where(User.org_id == org_id, User.is_active == True, or_(User.branch_id.is_(None), User.role == UserRole.ADMIN, open_branch))  # noqa: E712
    ) or 0


def limit_error(resource: str, current: int, maximum: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_402_PAYMENT_REQUIRED,
        detail={"code": "limit_exceeded", "resource": resource, "current": current, "max": maximum},
    )
