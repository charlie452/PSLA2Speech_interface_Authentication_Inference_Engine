from __future__ import annotations

import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import User, VocabularyEntry
from ..schemas import VocabularyCreate, VocabularyOut, VocabularyUpdate, VocabularyVerify
from ..security import audit
from ..security.deps import require_permissions
from ..security.rbac import Permission

router = APIRouter(prefix="/vocabulary", tags=["Vocabulary"])


@router.get("", response_model=list[VocabularyOut])
def list_vocabulary(
    domain: str | None = Query(default=None, pattern="^(greetings|directions|education|medical|general)$"),
    review_status: str | None = Query(default=None, pattern="^(pending|verified|correction)$"),
    _: User = Depends(require_permissions(Permission.VOCABULARY_READ)),
    db: Session = Depends(get_db),
) -> list[VocabularyOut]:
    stmt = select(VocabularyEntry).order_by(VocabularyEntry.sentence_code)
    if domain:
        stmt = stmt.where(VocabularyEntry.domain == domain)
    if review_status:
        stmt = stmt.where(VocabularyEntry.review_status == review_status)
    return [VocabularyOut.model_validate(row) for row in db.scalars(stmt).all()]


@router.post("", response_model=VocabularyOut, status_code=status.HTTP_201_CREATED)
def create_vocabulary(
    payload: VocabularyCreate,
    request: Request,
    user: User = Depends(require_permissions(Permission.VOCABULARY_WRITE)),
    db: Session = Depends(get_db),
) -> VocabularyOut:
    existing = db.scalar(
        select(VocabularyEntry).where(VocabularyEntry.sentence_code == payload.sentence_code)
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A sentence with this code already exists",
        )
    entry = VocabularyEntry(
        sentence_code=payload.sentence_code,
        glosses="|".join(payload.glosses),
        urdu_text=payload.urdu_text,
        roman_text=payload.roman_text,
        english_text=payload.english_text,
        quick_talk_rank=payload.quick_talk_rank,
        domain=payload.domain,
        created_by=user.id,
    )
    db.add(entry)
    db.flush()
    audit.record(
        db,
        action="vocabulary.created",
        request=request,
        actor=user,
        target_type="vocabulary",
        target_id=entry.id,
        detail=json.dumps({"sentence_code": entry.sentence_code}),
    )
    db.commit()
    return VocabularyOut.model_validate(entry)


@router.patch("/{entry_id}", response_model=VocabularyOut)
def update_vocabulary(
    entry_id: str,
    payload: VocabularyUpdate,
    request: Request,
    user: User = Depends(require_permissions(Permission.VOCABULARY_WRITE)),
    db: Session = Depends(get_db),
) -> VocabularyOut:
    entry = db.get(VocabularyEntry, entry_id)
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sentence not found")

    changed: dict[str, object] = {}
    if payload.glosses is not None:
        entry.glosses = "|".join(g.strip().upper() for g in payload.glosses if g.strip())
        changed["glosses"] = entry.glosses
    if payload.urdu_text is not None:
        entry.urdu_text = payload.urdu_text
        changed["urdu_text"] = entry.urdu_text
    if payload.domain is not None:
        entry.domain = payload.domain
        changed["domain"] = entry.domain
    for field in ("roman_text", "english_text", "quick_talk_rank"):
        if field in payload.model_fields_set:
            setattr(entry, field, getattr(payload, field))
            changed[field] = getattr(payload, field)

    # Any edit invalidates a previous expert verification.
    entry.review_status = "pending"
    entry.verified_by = None
    entry.verified_at = None

    audit.record(
        db,
        action="vocabulary.updated",
        request=request,
        actor=user,
        target_type="vocabulary",
        target_id=entry.id,
        detail=json.dumps(changed, ensure_ascii=False),
    )
    db.commit()
    return VocabularyOut.model_validate(entry)


@router.post("/{entry_id}/verify", response_model=VocabularyOut)
def verify_vocabulary(
    entry_id: str,
    payload: VocabularyVerify,
    request: Request,
    user: User = Depends(require_permissions(Permission.VOCABULARY_VERIFY)),
    db: Session = Depends(get_db),
) -> VocabularyOut:
    entry = db.get(VocabularyEntry, entry_id)
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sentence not found")

    entry.review_status = payload.decision
    entry.verified_by = user.id if payload.decision == "verified" else None
    entry.verified_at = datetime.now(timezone.utc) if payload.decision == "verified" else None
    audit.record(
        db,
        action=f"vocabulary.{payload.decision}",
        request=request,
        actor=user,
        target_type="vocabulary",
        target_id=entry.id,
        detail=payload.note,
    )
    db.commit()
    return VocabularyOut.model_validate(entry)
