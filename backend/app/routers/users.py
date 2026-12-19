from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from ..schemas import Message, RoleUpdate, StatusUpdate, UserPublic
from ..security import audit
from ..security.deps import require_permissions
from ..security.rbac import ROLE_LABELS, Permission

router = APIRouter(prefix="/users", tags=["User administration"])


def _developer_count(db: Session) -> int:
    return db.scalar(select(func.count(User.id)).where(User.role == "developer")) or 0


@router.get("", response_model=list[UserPublic])
def list_users(
    q: str | None = Query(default=None, max_length=120),
    role: str | None = Query(default=None, pattern="^(signer|listener|collector|expert|developer)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: User = Depends(require_permissions(Permission.USER_MANAGE)),
    db: Session = Depends(get_db),
) -> list[UserPublic]:
    stmt = select(User).order_by(User.created_at.desc())
    if role:
        stmt = stmt.where(User.role == role)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(func.lower(User.email).like(like) | func.lower(User.full_name).like(like))
    rows = db.scalars(stmt.limit(limit).offset(offset)).all()
    return [UserPublic.model_validate(row) for row in rows]


@router.patch("/{user_id}/role", response_model=UserPublic)
def change_role(
    user_id: str,
    payload: RoleUpdate,
    request: Request,
    actor: User = Depends(require_permissions(Permission.USER_MANAGE)),
    db: Session = Depends(get_db),
) -> UserPublic:
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if target.role == "developer" and payload.role != "developer" and _developer_count(db) <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The last developer account cannot be demoted",
        )
    if target.id == actor.id and payload.role != "developer":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You cannot remove your own developer role",
        )

    previous = target.role
    target.role = payload.role
    audit.record(
        db,
        action="user.role_changed",
        request=request,
        actor=actor,
        target_type="user",
        target_id=target.id,
        detail=json.dumps({"from": previous, "to": payload.role}),
    )
    db.commit()
    return UserPublic.model_validate(target)


@router.patch("/{user_id}/status", response_model=UserPublic)
def change_status(
    user_id: str,
    payload: StatusUpdate,
    request: Request,
    actor: User = Depends(require_permissions(Permission.USER_MANAGE)),
    db: Session = Depends(get_db),
) -> UserPublic:
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if target.id == actor.id and not payload.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="You cannot deactivate your own account"
        )
    if (
        target.role == "developer"
        and not payload.is_active
        and _developer_count(db) <= 1
    ):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="The last developer account cannot be deactivated",
        )

    target.is_active = payload.is_active
    audit.record(
        db,
        action="user.status_changed",
        request=request,
        actor=actor,
        target_type="user",
        target_id=target.id,
        detail=json.dumps({"is_active": payload.is_active}),
    )
    db.commit()
    return UserPublic.model_validate(target)


@router.get("/meta/roles", response_model=list[dict])
def role_metadata() -> list[dict]:
    return [{"value": key, "label": label} for key, label in ROLE_LABELS.items()]
