from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import diff, log_action
from app.core.database import get_session
from app.core.branch_scope import limit_error, scoped_branch, seat_count
from app.core.deps import get_current_active_user, require_roles
from app.core.security import hash_password, verify_password
from app.models.branch import Branch
from app.models.organization import Organization
from app.models.user import User, UserRole
from app.repositories.user import UserRepository
from app.schemas.user import UserCreate, UserOut, UserSelfUpdate, UserUpdate

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/", response_model=list[UserOut])
async def list_users(
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> list[UserOut]:
    repo = UserRepository(session)
    # Branch staff only see the people in their own branch.
    users = await repo.get_by_org(current_user.org_id, scoped_branch(current_user, None))
    return [UserOut.model_validate(u) for u in users]


@router.post("/", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def create_user(
    data: UserCreate,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(require_roles(UserRole.ADMIN)),
) -> UserOut:
    repo = UserRepository(session)
    org = await session.get(Organization, current_user.org_id)
    if org:
        user_count = await seat_count(session, current_user.org_id)
        if org.max_users is not None and user_count >= org.max_users:
            raise limit_error("users", user_count, org.max_users)
    user_data = data.model_dump(exclude={"pin"})
    user_data["org_id"] = current_user.org_id
    if data.role == UserRole.ADMIN:
        user_data["branch_id"] = None  # admins belong to the business, not a branch
    user_data["pin_hash"] = hash_password(data.pin)
    obj = User(**user_data)
    session.add(obj)
    await session.flush()
    await log_action(session, current_user, "user.created", "user", obj.id, obj.name,
                     {"role": data.role.value, "branch_id": user_data.get("branch_id")})
    loaded = await repo.get(obj.id)
    return UserOut.model_validate(loaded)


@router.get("/me", response_model=UserOut)
async def get_me(
    current_user: User = Depends(get_current_active_user),
) -> UserOut:
    return UserOut.model_validate(current_user)


@router.get("/{user_id}", response_model=UserOut)
async def get_user(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> UserOut:
    repo = UserRepository(session)
    user = await repo.get(user_id)
    if not user or user.org_id != current_user.org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return UserOut.model_validate(user)


@router.patch("/me", response_model=UserOut)
async def update_me(
    data: UserSelfUpdate,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(get_current_active_user),
) -> UserOut:
    repo = UserRepository(session)
    update_dict = data.model_dump(exclude_unset=True)
    current_pin = update_dict.pop("current_pin", None)
    if update_dict.get("pin") is not None:
        from app.services import pin_security
        await pin_security.assert_not_locked(current_user.id)
        if not current_pin or not verify_password(current_pin, current_user.pin_hash):
            left = await pin_security.record_failure(session, current_user, current_user.id, current_user.org_id)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Your current PIN is not right. " + pin_security.wrong_pin_detail(left))
        await pin_security.clear_failures(current_user.id)
    # Bringing someone back (or moving them to an open branch) takes a plan slot again.
    if "is_active" in update_dict or "branch_id" in update_dict:
        new_active = update_dict.get("is_active", user.is_active)
        new_branch_id = update_dict.get("branch_id", user.branch_id)
        new_branch = await session.get(Branch, new_branch_id) if new_branch_id else None
        takes_seat = new_active and (new_branch is None or new_branch.is_active)
        had_seat = user.is_active and not user.branch_closed
        org = await session.get(Organization, current_user.org_id)
        if takes_seat and not had_seat and org and org.max_users is not None:
            used = await seat_count(session, current_user.org_id)
            if used >= org.max_users:
                raise limit_error("users", used, org.max_users)
    if update_dict.get("role", user.role) == UserRole.ADMIN:
        update_dict["branch_id"] = None
    changes = diff(user, {k: v for k, v in update_dict.items() if k not in ("pin",)})
    if "pin" in update_dict:
        changes["pin"] = "changed"  # the PIN itself is never recorded
        update_dict["pin_hash"] = hash_password(update_dict.pop("pin"))
    await log_action(session, current_user, "user.updated", "user", user.id, user.name, {"changes": changes})
    for field, value in update_dict.items():
        setattr(current_user, field, value)
    session.add(current_user)
    await session.flush()
    loaded = await repo.get(current_user.id)
    return UserOut.model_validate(loaded)


@router.patch("/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    data: UserUpdate,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(require_roles(UserRole.ADMIN)),
) -> UserOut:
    repo = UserRepository(session)
    user = await repo.get(user_id)
    if not user or user.org_id != current_user.org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    update_dict = data.model_dump(exclude_unset=True)
    if "pin" in update_dict:
        update_dict["pin_hash"] = hash_password(update_dict.pop("pin"))
    for field, value in update_dict.items():
        setattr(user, field, value)
    session.add(user)
    await session.flush()
    loaded = await repo.get(user.id)
    return UserOut.model_validate(loaded)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: int,
    session: AsyncSession = Depends(get_session),
    current_user: User = Depends(require_roles(UserRole.ADMIN)),
) -> None:
    repo = UserRepository(session)
    user = await repo.get(user_id)
    if not user or user.org_id != current_user.org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    await log_action(session, current_user, "user.deleted", "user", user.id, user.name)
    await repo.delete(user)
