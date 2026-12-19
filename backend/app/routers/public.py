from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..database import get_db
from ..models import VocabularyEntry
from ..schemas import PublicVocabularyOut, TtsRequest
from ..security.rate_limit import limiter
from ..services import tts

router = APIRouter(prefix="/public", tags=["Public"])


@router.get("/vocabulary", response_model=list[PublicVocabularyOut])
def public_vocabulary(db: Session = Depends(get_db)) -> list[PublicVocabularyOut]:
    """Verified sentences for the public translator home (no authentication required).

    Only expert-verified entries are exposed, and only the fields the translator needs
    to show a phrase: unverified drafts, gloss-verification metadata, author ids and
    review timestamps stay behind authentication.
    """
    rows = db.scalars(
        select(VocabularyEntry)
        .where(VocabularyEntry.review_status == "verified")
        .order_by(VocabularyEntry.sentence_code)
    ).all()
    return [PublicVocabularyOut.model_validate(row) for row in rows]


@router.post("/tts")
async def public_tts(payload: TtsRequest, request: Request) -> Response:
    """Synthesize Urdu text with a neural Pakistani Urdu voice (MP3).

    Public because the translator home is usable without an account. The text
    is validated (1-500 characters), rate-limited per IP, cached in memory and
    sent to the online speech provider without any user identifiers. Audio is
    returned as ``audio/mpeg``; provider or network failures map to a clean 503
    so the browser can fall back to its local speechSynthesis voice.
    """
    settings = get_settings()
    client = request.client
    ip = client[0] if client else "unknown"
    retry = limiter.hit(f"tts:{ip}", settings.rate_limit_tts, settings.rate_limit_window)
    if retry:
        raise HTTPException(
            status_code=429,
            detail="Too many speech requests. Please wait and try again.",
            headers={"Retry-After": str(retry)},
        )
    try:
        audio = await tts.synthesize_urdu(payload.text, voice=payload.voice, rate=payload.rate)
    except tts.TtsError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return Response(
        content=audio,
        media_type="audio/mpeg",
        headers={"Content-Disposition": 'inline; filename="psl2speech-urdu.mp3"'},
    )
