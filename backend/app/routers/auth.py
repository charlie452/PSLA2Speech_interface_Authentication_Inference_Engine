from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import get_db
from ..models import PasswordHistory, RecoveryCode, RefreshToken, User, new_id
from ..schemas import (
    ChangePasswordRequest,
    LoginRequest,
    Message,
    MfaRequiredResponse,
    MfaVerifyRequest,
    ProfileUpdate,
    RegisterRequest,
    SessionInfo,
    TokenResponse,
    TotpDisableRequest,
    TotpEnableRequest,
    TotpEnableResponse,
    TotpSetupResponse,
    UserPublic,
)
from ..security import audit, totp
from ..security.cookies import (
    REFRESH_COOKIE,
    clear_auth_cookies,
    set_csrf_cookie,
    set_refresh_cookie,
    verify_csrf,
)
from ..security.deps import get_current_user
from ..security.passwords import (
    PasswordPolicyError,
    enforce_password_policy,
    hash_password,
    needs_rehash,
    verify_dummy_password,
    verify_password,
)
from ..security.rate_limit import limiter
from ..security.tokens import (
    TokenError,
    create_access_token,
    create_mfa_token,
    decode_mfa_token,
    hash_refresh_token,
    new_csrf_token,
    new_refresh_token,
    refresh_expiry,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])

GENERIC_LOGIN_ERROR = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Invalid email or password",
)


def _rate_limit(request: Request, bucket: str, limit: int, extra: str = "") -> None:
    settings = get_settings()
    ip = request.client.host if request.client else "unknown"
    key = f"{bucket}:{ip}:{extra}"
    retry_after = limiter.hit(key, limit, settings.rate_limit_window)
    if retry_after:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Please wait and try again.",
            headers={"Retry-After": str(retry_after)},
        )


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _issue_session(
    db: Session,
    response: Response,
    request: Request,
    user: User,
    *,
    family_id: str | None = None,
    action: str = "auth.login.success",
) -> TokenResponse:
    settings = get_settings()
    raw_refresh = new_refresh_token()
    token_row = RefreshToken(
        user_id=user.id,
        family_id=family_id or new_id(),
        token_hash=hash_refresh_token(raw_refresh),
        expires_at=refresh_expiry(),
        ip_address=audit.client_ip(request),
        user_agent=audit.user_agent(request),
    )
    db.add(token_row)

    access_token, expires_in = create_access_token(user.id, user.role, user.password_changed_at)
    csrf = new_csrf_token()
    max_age = settings.refresh_token_days * 86400
    set_refresh_cookie(response, raw_refresh, max_age)
    set_csrf_cookie(response, csrf, max_age)

    audit.record(db, action=action, request=request, actor=user, target_type="user", target_id=user.id)
    db.commit()
    return TokenResponse(access_token=access_token, expires_in=expires_in, user=UserPublic.model_validate(user))


def _revoke_family(db: Session, family_id: str) -> int:
    result = db.execute(
        update(RefreshToken)
        .where(RefreshToken.family_id == family_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=datetime.now(timezone.utc))
    )
    return result.rowcount or 0


@router.post("/register", response_model=UserPublic, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> UserPublic:
    _rate_limit(request, "register", get_settings().rate_limit_register)
    email = str(payload.email).lower()

    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        audit.record(
            db,
            action="auth.register.duplicate",
            request=request,
            actor_email=email,
            outcome="failure",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        )

    try:
        enforce_password_policy(payload.password, email=email, name=payload.full_name)
    except PasswordPolicyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Password does not meet the policy", "problems": exc.problems},
        )

    user = User(
        email=email,
        full_name=payload.full_name,
        role=payload.role,
        password_hash=hash_password(payload.password),
        is_verified=not get_settings().require_email_verification,
    )
    db.add(user)
    db.flush()
    db.add(PasswordHistory(user_id=user.id, password_hash=user.password_hash))
    audit.record(
        db,
        action="auth.register.success",
        request=request,
        actor=user,
        target_type="user",
        target_id=user.id,
    )
    db.commit()
    return UserPublic.model_validate(user)


@router.post("/login", response_model=None)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    settings = get_settings()
    email = str(payload.email).lower()
    _rate_limit(request, "login-ip", settings.rate_limit_login)
    _rate_limit(request, "login-account", settings.rate_limit_login, extra=email)

    user = db.scalar(select(User).where(User.email == email))
    if user is None:
        verify_dummy_password(payload.password)
        audit.record(
            db,
            action="auth.login.failure",
            request=request,
            actor_email=email,
            outcome="failure",
            detail="unknown account",
        )
        db.commit()
        raise GENERIC_LOGIN_ERROR

    now = datetime.now(timezone.utc)
    locked_until = _as_utc(user.locked_until)
    if locked_until is not None and locked_until > now:
        retry = max(1, int((locked_until - now).total_seconds()))
        audit.record(
            db,
            action="auth.login.locked",
            request=request,
            actor=user,
            outcome="denied",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Account temporarily locked after repeated failures",
            headers={"Retry-After": str(retry)},
        )

    if not verify_password(payload.password, user.password_hash):
        user.failed_login_attempts += 1
        detail = None
        if user.failed_login_attempts >= settings.lockout_threshold:
            user.locked_until = now + timedelta(minutes=settings.lockout_minutes)
            user.failed_login_attempts = 0
            detail = f"locked for {settings.lockout_minutes} minutes"
        audit.record(
            db,
            action="auth.login.failure",
            request=request,
            actor=user,
            outcome="failure",
            detail=detail,
        )
        db.commit()
        raise GENERIC_LOGIN_ERROR

    if not user.is_active:
        audit.record(
            db, action="auth.login.disabled", request=request, actor=user, outcome="denied"
        )
        db.commit()
        raise GENERIC_LOGIN_ERROR

    if settings.require_email_verification and not user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verify your email address before signing in",
        )

    # Successful password step: clear counters and upgrade the hash if needed.
    user.failed_login_attempts = 0
    user.locked_until = None
    user.last_login_at = now
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(payload.password)

    if user.totp_enabled:
        mfa_token, expires_in = create_mfa_token(user.id)
        audit.record(
            db, action="auth.mfa.challenge", request=request, actor=user, outcome="success"
        )
        db.commit()
        return MfaRequiredResponse(mfa_token=mfa_token, expires_in=expires_in)

    return _issue_session(db, response, request, user)


@router.post("/login/2fa", response_model=TokenResponse)
def login_2fa(
    payload: MfaVerifyRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    _rate_limit(request, "mfa", get_settings().rate_limit_mfa)
    try:
        claims = decode_mfa_token(payload.mfa_token)
    except TokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Verification session expired. Sign in again.",
        )

    user = db.get(User, claims["sub"])
    if user is None or not user.is_active or not user.totp_enabled or not user.totp_secret_enc:
        raise GENERIC_LOGIN_ERROR

    secret = totp.decrypt_secret(user.totp_secret_enc)
    try:
        step = totp.verify_code(secret, payload.code, last_step=user.totp_last_step)
        user.totp_last_step = step
        audit.record(db, action="auth.mfa.success", request=request, actor=user)
        user.failed_login_attempts = 0
        user.last_login_at = datetime.now(timezone.utc)
        return _issue_session(db, response, request, user)
    except totp.TotpError:
        # Fall back to a single-use recovery code.
        code_hash = totp.hash_recovery_code(payload.code)
        recovery = db.scalar(
            select(RecoveryCode).where(
                RecoveryCode.user_id == user.id,
                RecoveryCode.code_hash == code_hash,
                RecoveryCode.used_at.is_(None),
            )
        )
        if recovery is None:
            audit.record(
                db,
                action="auth.mfa.failure",
                request=request,
                actor=user,
                outcome="failure",
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid verification code",
            )
        recovery.used_at = datetime.now(timezone.utc)
        audit.record(
            db,
            action="auth.mfa.recovery_used",
            request=request,
            actor=user,
            outcome="success",
        )
        user.last_login_at = datetime.now(timezone.utc)
        return _issue_session(db, response, request, user)


@router.post("/refresh", response_model=TokenResponse)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    if not verify_csrf(request):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid CSRF token",
        )

    raw_token = request.cookies.get(REFRESH_COOKIE)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="No active session"
        )

    token_hash = hash_refresh_token(raw_token)
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash))
    if row is None:
        clear_auth_cookies(response)
        audit.record(
            db,
            action="auth.refresh.unknown",
            request=request,
            outcome="failure",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Session is no longer valid"
        )

    now = datetime.now(timezone.utc)
    expires_at = _as_utc(row.expires_at)
    if row.revoked_at is not None:
        # A rotated token is being replayed: assume theft and kill the family.
        revoked = _revoke_family(db, row.family_id)
        audit.record(
            db,
            action="auth.refresh.reuse_detected",
            request=request,
            actor_email=None,
            outcome="denied",
            target_type="refresh_family",
            target_id=row.family_id,
            detail=json.dumps({"revoked_tokens": revoked}),
        )
        db.commit()
        clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session reuse detected. All sessions were revoked.",
        )

    if expires_at is not None and expires_at <= now:
        row.revoked_at = now
        db.commit()
        clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired"
        )

    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        row.revoked_at = now
        db.commit()
        clear_auth_cookies(response)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is not active"
        )

    row.revoked_at = now
    return _issue_session(
        db, response, request, user, family_id=row.family_id, action="auth.refresh.rotated"
    )


@router.post("/logout", response_model=Message)
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> Message:
    if not verify_csrf(request):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Missing or invalid CSRF token"
        )
    raw_token = request.cookies.get(REFRESH_COOKIE)
    if raw_token:
        row = db.scalar(
            select(RefreshToken).where(
                RefreshToken.token_hash == hash_refresh_token(raw_token)
            )
        )
        if row is not None and row.revoked_at is None:
            row.revoked_at = datetime.now(timezone.utc)
            audit.record(
                db,
                action="auth.logout",
                request=request,
                actor_email=None,
                target_type="refresh_token",
                target_id=row.id,
            )
            db.commit()
    clear_auth_cookies(response)
    return Message(message="Signed out")


@router.post("/logout-all", response_model=Message)
def logout_all(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Message:
    revoked = db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=datetime.now(timezone.utc))
    ).rowcount
    audit.record(
        db,
        action="auth.logout_all",
        request=request,
        actor=user,
        detail=json.dumps({"revoked_tokens": revoked}),
    )
    db.commit()
    clear_auth_cookies(response)
    return Message(message="All sessions revoked")


@router.get("/me", response_model=UserPublic)
def me(user: User = Depends(get_current_user)) -> UserPublic:
    return UserPublic.model_validate(user)


@router.patch("/me", response_model=UserPublic)
def update_profile(
    payload: ProfileUpdate,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserPublic:
    user.full_name = " ".join(payload.full_name.split())
    audit.record(
        db, action="profile.updated", request=request, actor=user, target_type="user", target_id=user.id
    )
    db.commit()
    return UserPublic.model_validate(user)


@router.post("/change-password", response_model=TokenResponse)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TokenResponse:
    if not verify_password(payload.current_password, user.password_hash):
        audit.record(
            db,
            action="password.change.failure",
            request=request,
            actor=user,
            outcome="failure",
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect"
        )

    try:
        enforce_password_policy(payload.new_password, email=user.email, name=user.full_name)
    except PasswordPolicyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Password does not meet the policy", "problems": exc.problems},
        )

    history = db.scalars(
        select(PasswordHistory)
        .where(PasswordHistory.user_id == user.id)
        .order_by(PasswordHistory.created_at.desc())
        .limit(3)
    ).all()
    for old in history:
        if verify_password(payload.new_password, old.password_hash):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Do not reuse one of your last three passwords",
            )

    user.password_hash = hash_password(payload.new_password)
    user.password_changed_at = datetime.now(timezone.utc)
    db.add(PasswordHistory(user_id=user.id, password_hash=user.password_hash))
    db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=datetime.now(timezone.utc))
    )
    audit.record(db, action="password.changed", request=request, actor=user)
    return _issue_session(db, response, request, user, action="auth.session.reissued")


@router.get("/sessions", response_model=list[SessionInfo])
def list_sessions(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[SessionInfo]:
    now = datetime.now(timezone.utc)
    rows = db.scalars(
        select(RefreshToken)
        .where(
            RefreshToken.user_id == user.id,
            RefreshToken.revoked_at.is_(None),
            RefreshToken.expires_at > now,
        )
        .order_by(RefreshToken.issued_at.desc())
    ).all()
    return [SessionInfo.model_validate(row) for row in rows]


@router.delete("/sessions/{session_id}", response_model=Message)
def revoke_session(
    session_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Message:
    row = db.get(RefreshToken, session_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        audit.record(
            db,
            action="auth.session.revoked",
            request=request,
            actor=user,
            target_type="refresh_token",
            target_id=row.id,
        )
        db.commit()
    return Message(message="Session revoked")


@router.post("/2fa/setup", response_model=TotpSetupResponse)
def setup_totp(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> TotpSetupResponse:
    if user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Two-factor authentication is already enabled",
        )
    secret = totp.generate_secret()
    user.totp_secret_enc = totp.encrypt_secret(secret)
    db.commit()
    settings = get_settings()
    return TotpSetupResponse(
        secret=secret,
        otpauth_uri=totp.provisioning_uri(secret, user.email),
        issuer=settings.totp_issuer,
    )


@router.post("/2fa/enable", response_model=TotpEnableResponse)
def enable_totp(
    payload: TotpEnableRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TotpEnableResponse:
    if user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Two-factor is already enabled"
        )
    if not user.totp_secret_enc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Start the 2FA setup first"
        )
    secret = totp.decrypt_secret(user.totp_secret_enc)
    try:
        step = totp.verify_code(secret, payload.code, last_step=0)
    except totp.TotpError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    user.totp_enabled = True
    user.totp_last_step = step
    db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id).delete()
    codes = totp.generate_recovery_codes()
    for code in codes:
        db.add(RecoveryCode(user_id=user.id, code_hash=totp.hash_recovery_code(code)))
    audit.record(db, action="auth.mfa.enabled", request=request, actor=user)
    db.commit()
    return TotpEnableResponse(recovery_codes=codes)


@router.post("/2fa/disable", response_model=Message)
def disable_totp(
    payload: TotpDisableRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Message:
    if not user.totp_enabled or not user.totp_secret_enc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Two-factor is not enabled"
        )
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Password is incorrect"
        )
    secret = totp.decrypt_secret(user.totp_secret_enc)
    try:
        totp.verify_code(secret, payload.code, last_step=user.totp_last_step)
    except totp.TotpError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    user.totp_enabled = False
    user.totp_secret_enc = None
    user.totp_last_step = 0
    db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id).delete()
    audit.record(db, action="auth.mfa.disabled", request=request, actor=user)
    db.commit()
    return Message(message="Two-factor authentication disabled")
