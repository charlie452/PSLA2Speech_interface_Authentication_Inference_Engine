from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User
from . import audit
from .rbac import Permission, has_all_permissions
from .tokens import TokenError, decode_access_token, password_stamp

bearer_scheme = HTTPBearer(auto_error=False, description="JWT access token")

CREDENTIALS_ERROR = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Authentication required",
    headers={"WWW-Authenticate": "Bearer"},
)


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise CREDENTIALS_ERROR
    try:
        payload = decode_access_token(credentials.credentials)
    except TokenError:
        raise CREDENTIALS_ERROR

    user = db.get(User, payload.get("sub"))
    if user is None or not user.is_active:
        raise CREDENTIALS_ERROR

    # Password changes invalidate every access token issued before them.
    if password_stamp(user.password_changed_at) != int(payload.get("pwd", -1)):
        raise CREDENTIALS_ERROR

    request.state.user = user
    return user


def require_permissions(*permissions: Permission):
    """Dependency factory: require every listed permission."""

    def dependency(
        request: Request,
        user: User = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> User:
        if not has_all_permissions(user.role, permissions):
            audit.record(
                db,
                action="rbac.denied",
                request=request,
                actor=user,
                outcome="denied",
                detail="Required: " + ", ".join(p.value for p in permissions),
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action",
            )
        return user

    return dependency
