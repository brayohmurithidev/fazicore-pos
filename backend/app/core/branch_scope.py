"""Which branch(es) a signed-in user may see.

Admins, and managers who are not tied to a branch (head managers), see the
whole business and may narrow to one branch by asking for it. Everyone else
(branch managers, stock keepers, cashiers) only ever sees their own branch,
whatever they ask for.
"""
from sqlalchemy import func, select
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
