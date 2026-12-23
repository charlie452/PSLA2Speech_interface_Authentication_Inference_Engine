from __future__ import annotations

import json
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import LiveSession, RecognitionEvent, StageTiming, User, Utterance
from ..schemas import (
    EngineCandidate,
    LiveSessionCreate,
    LiveSessionOut,
    RecognitionEngineOut,
    RecognitionEngineRequest,
    RecognitionEventCreate,
    RecognitionEventOut,
    RecognitionFrameOut,
    RecognitionFrameRequest,
)
from ..security import audit
from ..security.deps import get_current_user, require_permissions
from ..security.rbac import Permission, has_permission
from ..services import psl_engine

router = APIRouter(prefix="/live-sessions", tags=["Live sessions"])


def _owned_session(db: Session, session_id: str, user: User, *, write: bool = False) -> LiveSession:
    session = db.get(LiveSession, session_id)
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")
    if session.owner_id == user.id or user.role == "developer":
        return session
    # Read-only roles (hearing listener, collector, expert) may review transcripts
    # only when their role carries the matching read-all permission.
    if not write and (
        has_permission(user.role, Permission.SESSION_READ_ALL)
        or has_permission(user.role, Permission.TRANSCRIPT_READ_ALL)
    ):
        return session
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN, detail="This session belongs to another user"
    )


@router.post("", response_model=LiveSessionOut, status_code=status.HTTP_201_CREATED)
def start_session(
    payload: LiveSessionCreate,
    request: Request,
    user: User = Depends(require_permissions(Permission.SESSION_START)),
    db: Session = Depends(get_db),
) -> LiveSessionOut:
    running = db.scalar(
        select(LiveSession).where(
            LiveSession.owner_id == user.id, LiveSession.status == "running"
        )
    )
    if running is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A live session is already running",
        )
    session = LiveSession(
        owner_id=user.id,
        model_version=payload.model_version,
        confidence_threshold=payload.confidence_threshold,
    )
    db.add(session)
    db.flush()
    audit.record(
        db,
        action="session.started",
        request=request,
        actor=user,
        target_type="live_session",
        target_id=session.id,
        detail=json.dumps({"model_version": payload.model_version}),
    )
    db.commit()
    return LiveSessionOut.model_validate(session)


@router.post("/{session_id}/stop", response_model=LiveSessionOut)
def stop_session(
    session_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LiveSessionOut:
    session = _owned_session(db, session_id, user, write=True)
    if session.status == "running":
        session.status = "stopped"
        session.ended_at = datetime.now(timezone.utc)
        audit.record(
            db,
            action="session.stopped",
            request=request,
            actor=user,
            target_type="live_session",
            target_id=session.id,
        )
        db.commit()
    return LiveSessionOut.model_validate(session)


@router.post(
    "/{session_id}/events",
    response_model=RecognitionEventOut,
    status_code=status.HTTP_201_CREATED,
)
def add_event(
    session_id: str,
    payload: RecognitionEventCreate,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecognitionEventOut:
    session = _owned_session(db, session_id, user, write=True)
    if session.status != "running":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Session is not running"
        )
    if payload.outcome != "accepted" and payload.spoken:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A non-accepted recognition must not produce speech (FR-08)",
        )
    if payload.outcome == "accepted" and payload.confidence < session.confidence_threshold:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Confidence is below the session threshold; outcome must be low_confidence",
        )

    event = RecognitionEvent(
        live_session_id=session.id,
        gloss_output=payload.gloss_output,
        confidence=payload.confidence,
        outcome=payload.outcome,
    )
    db.add(event)
    db.flush()

    if payload.outcome == "accepted" and payload.urdu_text:
        db.add(
            Utterance(
                event_id=event.id,
                urdu_text=payload.urdu_text,
                spoken=payload.spoken,
            )
        )
    for stage, duration in payload.timings.items():
        db.add(
            StageTiming(
                event_id=event.id,
                stage=stage[:40],
                duration_ms=float(duration),
            )
        )

    audit.record(
        db,
        action="recognition.event.created",
        request=request,
        actor=user,
        target_type="recognition_event",
        target_id=event.id,
        detail=json.dumps(
            {"outcome": payload.outcome, "confidence": payload.confidence}
        ),
    )
    db.commit()
    return RecognitionEventOut.model_validate(event)


@router.post(
    "/{session_id}/recognize",
    response_model=RecognitionEngineOut,
    status_code=status.HTTP_201_CREATED,
)
def recognize_with_engine(
    session_id: str,
    payload: RecognitionEngineRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecognitionEngineOut:
    """Run top-k word candidates through the prototype's KRR engine and store the result.

    The PSL prototype (``psl_prototype_final``) produces top-k word guesses; this
    endpoint forwards them to its Prolog knowledge base, which re-ranks the
    combinations, builds the English + Urdu sentence and reports unused words. The
    result is persisted exactly like a simulator event so FR-08 holds: a below
    threshold or empty candidate list never produces Urdu text or speech.
    """
    session = _owned_session(db, session_id, user, write=True)
    if session.status != "running":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Session is not running"
        )

    candidates = [[c.model_dump() for c in position] for position in payload.candidates]
    started = time.perf_counter()
    try:
        result = psl_engine.best_sentence(candidates, use_krr=True)
    except psl_engine.EngineError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        )
    engine_ms = round((time.perf_counter() - started) * 1000, 1)

    top_confidence = max((c["prob"] for c in candidates[0]), default=0.0)
    raw_words = result.get("words")
    words = (
        [str(w).strip()[:32] for w in raw_words if str(w).strip()][:8]
        if isinstance(raw_words, list)
        else []
    )
    engine_urdu = str(result.get("ur") or "").strip()[:500]
    engine_english = str(result.get("en") or "").strip()[:500]
    engine_frame = str(result.get("frame") or "").strip()[:120] or None
    if not words:
        outcome = "out_of_vocabulary"
        urdu_text = None
        gloss_output = None
    elif top_confidence < session.confidence_threshold:
        outcome = "low_confidence"
        urdu_text = None
        gloss_output = "|".join(w.upper() for w in words)[:500]
    elif engine_urdu:
        outcome = "accepted"
        urdu_text = engine_urdu
        gloss_output = "|".join(w.upper() for w in words)[:500]
    else:
        # The engine recognised word ids but could not build a sentence, so no
        # utterance exists to store or speak (FR-08).
        outcome = "out_of_vocabulary"
        urdu_text = None
        gloss_output = None

    spoken = bool(payload.spoken and outcome == "accepted" and urdu_text)
    timings = {"krr+sentence": engine_ms}

    event = RecognitionEvent(
        live_session_id=session.id,
        gloss_output=gloss_output,
        confidence=round(float(top_confidence), 4),
        outcome=outcome,
    )
    db.add(event)
    db.flush()

    if outcome == "accepted" and urdu_text:
        db.add(Utterance(event_id=event.id, urdu_text=urdu_text, spoken=spoken))
    for stage, duration in timings.items():
        db.add(StageTiming(event_id=event.id, stage=stage, duration_ms=float(duration)))

    audit.record(
        db,
        action="recognition.event.created",
        request=request,
        actor=user,
        target_type="recognition_event",
        target_id=event.id,
        detail=json.dumps(
            {
                "outcome": outcome,
                "confidence": event.confidence,
                "engine": "psl-krr",
                "frame": engine_frame,
            }
        ),
    )
    db.commit()
    return RecognitionEngineOut(
        id=event.id,
        live_session_id=event.live_session_id,
        gloss_output=event.gloss_output,
        confidence=event.confidence,
        outcome=event.outcome,
        created_at=event.created_at,
        english_text=engine_english if outcome == "accepted" and engine_english else None,
        urdu_text=urdu_text,
        spoken=spoken,
        words=words,
        valid=bool(result.get("valid")),
        frame=engine_frame,
        reranked=bool(result.get("reranked")),
        timings=timings,
    )


@router.post("/{session_id}/realtime/frame", response_model=RecognitionFrameOut)
def realtime_frame(
    session_id: str,
    payload: RecognitionFrameRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RecognitionFrameOut:
    """Forward one webcam frame to the engine's live recognizer.

    The engine keeps a segmenter per session id and returns the top-3 candidates
    when a sign finishes; persisting and speaking still go through ``/recognize``.
    """
    session = _owned_session(db, session_id, user, write=True)
    if session.status != "running":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Session is not running"
        )
    try:
        result = psl_engine.realtime_frame(session.id, payload.image)
    except psl_engine.EngineError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        )
    detected: list[EngineCandidate] = []
    raw_detected = result.get("detected")
    if isinstance(raw_detected, list):
        for item in raw_detected:
            if len(detected) >= 3:
                break
            if not isinstance(item, dict):
                continue
            word = str(item.get("word") or "").strip().lower()[:32]
            try:
                prob = float(item.get("prob"))
            except (TypeError, ValueError):
                continue
            if not word or not word.replace("_", "").isalpha():
                continue
            detected.append(EngineCandidate(word=word, prob=min(max(prob, 0.0), 1.0)))
    return RecognitionFrameOut(
        signing=bool(result.get("signing")),
        active=bool(result.get("active")),
        detected=detected,
    )


@router.post("/{session_id}/realtime/reset")
def realtime_reset(
    session_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    session = _owned_session(db, session_id, user, write=True)
    try:
        psl_engine.realtime_reset(session.id)
    except psl_engine.EngineError:
        pass
    return {"status": "ok"}


@router.get("", response_model=list[LiveSessionOut])
def list_sessions(
    status_filter: str | None = Query(default=None, alias="status", pattern="^(running|stopped)$"),
    limit: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[LiveSessionOut]:
    stmt = select(LiveSession).order_by(LiveSession.started_at.desc()).limit(limit)
    if not has_permission(user.role, Permission.SESSION_READ_ALL):
        stmt = stmt.where(LiveSession.owner_id == user.id)
    if status_filter:
        stmt = stmt.where(LiveSession.status == status_filter)
    return [LiveSessionOut.model_validate(row) for row in db.scalars(stmt).all()]


@router.get("/{session_id}/transcript", response_model=dict)
def transcript(
    session_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    session = _owned_session(db, session_id, user)
    events = db.scalars(
        select(RecognitionEvent)
        .where(RecognitionEvent.live_session_id == session.id)
        .order_by(RecognitionEvent.created_at)
    ).all()

    rows = []
    for event in events:
        utterance = db.scalar(select(Utterance).where(Utterance.event_id == event.id))
        timings = db.scalars(
            select(StageTiming).where(StageTiming.event_id == event.id)
        ).all()
        rows.append(
            {
                "id": event.id,
                "gloss_output": event.gloss_output,
                "confidence": event.confidence,
                "outcome": event.outcome,
                "created_at": event.created_at,
                "urdu_text": utterance.urdu_text if utterance else None,
                "spoken": utterance.spoken if utterance else False,
                "timings": {t.stage: t.duration_ms for t in timings},
            }
        )
    return {
        "session": LiveSessionOut.model_validate(session).model_dump(mode="json"),
        "events": rows,
    }
