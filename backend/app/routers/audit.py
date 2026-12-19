from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import AuditLog, User
from ..schemas import AuditEntry
from ..security import audit
from ..security.deps import require_permissions
from ..security.rbac import Permission

router = APIRouter(prefix="/audit", tags=["Audit trail"])


@router.get("", response_model=list[AuditEntry])
def list_audit(
    request: Request,
    action: str | None = Query(default=None, max_length=64),
    outcome: str | None = Query(default=None, pattern="^(success|failure|denied)$"),
    actor_email: str | None = Query(default=None, max_length=320),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    actor: User = Depends(require_permissions(Permission.AUDIT_READ)),
    db: Session = Depends(get_db),
) -> list[AuditEntry]:
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc())
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if outcome:
        stmt = stmt.where(AuditLog.outcome == outcome)
    if actor_email:
        stmt = stmt.where(AuditLog.actor_email == actor_email.lower())
    rows = db.scalars(stmt.limit(limit).offset(offset)).all()
    audit.record(db, action="audit.viewed", request=request, actor=actor)
    db.commit()
    return [AuditEntry.model_validate(row) for row in rows]
