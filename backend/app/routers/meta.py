from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import get_db
from ..schemas import PASSWORD_MIN
from ..security.rbac import ROLE_LABELS
from ..services import tts

router = APIRouter(tags=["System"])


@router.get("/health", response_model=dict)
def health(db: Session = Depends(get_db)) -> dict:
    settings = get_settings()
    try:
        db.execute(text("SELECT 1"))
        database = "ok"
    except Exception:  # pragma: no cover - only hit when SQLite is unavailable
        database = "error"
    return {
        "status": "ok" if database == "ok" else "degraded",
        "service": settings.app_name,
        "environment": settings.env,
        "database": database,
        "inference_engine": {
            "enabled": settings.psl_engine_enabled,
            "url": settings.psl_engine_url,
        },
        "tts": {
            "enabled": settings.psl_tts_enabled,
            "provider": "edge-tts",
            "voices": {"women": tts.VOICE_MAP["women"], "men": tts.VOICE_MAP["men"]},
        },
    }


@router.get("/meta/security", response_model=dict)
def security_meta() -> dict:
    """Public policy metadata so the React client can mirror server rules."""
    settings = get_settings()
    return {
        "password": {
            "min_length": PASSWORD_MIN,
            "max_length": 128,
            "requires_upper": True,
            "requires_lower": True,
            "requires_digit": True,
            "requires_symbol": True,
        },
        "roles": [{"value": key, "label": label} for key, label in ROLE_LABELS.items()],
        "lockout_threshold": settings.lockout_threshold,
        "lockout_minutes": settings.lockout_minutes,
        "access_token_minutes": settings.access_token_minutes,
        "refresh_token_days": settings.refresh_token_days,
        "mfa": "TOTP (RFC 6238) with single-use recovery codes",
    }
