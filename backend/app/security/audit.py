from __future__ import annotations

from fastapi import Request
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import AuditLog, User


def client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    settings = get_settings()
    if settings.trust_proxy:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()[:64]
    if request.client is None:
        return None
    return request.client.host[:64]


def user_agent(request: Request | None) -> str | None:
    if request is None:
        return None
    return (request.headers.get("user-agent") or "")[:255] or None


def record(
    db: Session,
    *,
    action: str,
    request: Request | None = None,
    actor: User | None = None,
    actor_email: str | None = None,
    outcome: str = "success",
    target_type: str | None = None,
    target_id: str | None = None,
    detail: str | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_id=actor.id if actor else None,
        actor_email=actor.email if actor else actor_email,
        action=action,
        outcome=outcome,
        target_type=target_type,
        target_id=target_id,
        ip_address=client_ip(request),
        user_agent=user_agent(request),
        detail=detail,
    )
    db.add(entry)
    return entry
