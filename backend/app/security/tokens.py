from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt

from ..config import get_settings


class TokenError(Exception):
    """Raised when a token is missing, malformed, expired or otherwise invalid."""


def _settings():
    return get_settings()


def password_stamp(changed_at: datetime) -> int:
    """Exact epoch microseconds for a password-change timestamp.

    Microseconds (not seconds) are essential: a password change immediately after
    signing in must still produce a different stamp, otherwise access tokens issued
    in the same wall-clock second would survive the change.
    """
    if changed_at.tzinfo is None:
        changed_at = changed_at.replace(tzinfo=timezone.utc)
    else:
        changed_at = changed_at.astimezone(timezone.utc)
    delta = changed_at - datetime(1970, 1, 1, tzinfo=timezone.utc)
    return (delta.days * 86_400 + delta.seconds) * 1_000_000 + delta.microseconds


def create_access_token(user_id: str, role: str, password_changed_at: datetime) -> tuple[str, int]:
    settings = _settings()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=settings.access_token_minutes)
    payload: dict[str, Any] = {
        "sub": user_id,
        "role": role,
        "type": "access",
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "nbf": int(now.timestamp()),
        "exp": int(expires.timestamp()),
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "pwd": password_stamp(password_changed_at),
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, settings.access_token_minutes * 60


def decode_access_token(token: str) -> dict[str, Any]:
    settings = _settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            audience=settings.jwt_audience,
            issuer=settings.jwt_issuer,
            options={"require": ["exp", "iat", "sub", "iss", "aud", "jti"]},
        )
    except jwt.PyJWTError as exc:  # includes expiry, signature and claim errors
        raise TokenError("Invalid or expired access token") from exc
    if payload.get("type") != "access":
        raise TokenError("Wrong token type")
    return payload


def create_mfa_token(user_id: str) -> tuple[str, int]:
    """Short-lived, single-purpose token issued after the password step."""
    settings = _settings()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(minutes=settings.mfa_token_minutes)
    payload = {
        "sub": user_id,
        "type": "mfa",
        "jti": str(uuid.uuid4()),
        "iat": int(now.timestamp()),
        "exp": int(expires.timestamp()),
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, settings.mfa_token_minutes * 60


def decode_mfa_token(token: str) -> dict[str, Any]:
    settings = _settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            audience=settings.jwt_audience,
            issuer=settings.jwt_issuer,
            options={"require": ["exp", "iat", "sub", "iss", "aud", "jti"]},
        )
    except jwt.PyJWTError as exc:
        raise TokenError("Invalid or expired verification token") from exc
    if payload.get("type") != "mfa":
        raise TokenError("Wrong token type")
    return payload


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def refresh_expiry() -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=_settings().refresh_token_days)


def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)
