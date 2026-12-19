from __future__ import annotations

import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ConsentRecord, DatasetSample, User, VocabularyEntry
from ..schemas import ConsentCreate, ConsentOut, SampleCreate, SampleOut, UserPublic
from ..security import audit
from ..security.deps import get_current_user, require_permissions
from ..security.rbac import Permission

router = APIRouter(tags=["Consent and dataset"])


def _can_act_for_signers(user: User) -> bool:
    return user.role in {"collector", "developer"}


@router.get("/signers", response_model=list[UserPublic])
def list_signers(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[UserPublic]:
    """Pseudonymous signer directory for collectors, experts and developers."""
    if user.role not in {"collector", "expert", "developer"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view signer accounts",
        )
    rows = db.scalars(
        select(User).where(User.role == "signer").order_by(User.full_name)
    ).all()
    return [UserPublic.model_validate(row) for row in rows]


@router.post("/consent", response_model=ConsentOut, status_code=status.HTTP_201_CREATED)
def record_consent(
    payload: ConsentCreate,
    request: Request,
    user: User = Depends(require_permissions(Permission.CONSENT_WRITE)),
    db: Session = Depends(get_db),
) -> ConsentOut:
    signer = db.get(User, payload.signer_id)
    if signer is None or signer.role != "signer":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Signer account not found"
        )
    if user.role == "signer" and user.id != signer.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A signer can only record consent for their own account",
        )

    active = db.scalar(
        select(ConsentRecord).where(
            ConsentRecord.signer_id == signer.id, ConsentRecord.withdrawn_at.is_(None)
        )
    )
    if active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An active consent record already exists for this signer",
        )

    consent = ConsentRecord(
        signer_id=signer.id,
        scope=payload.scope,
        video_allowed=payload.video_allowed,
        recorded_by=user.id,
    )
    db.add(consent)
    db.flush()
    audit.record(
        db,
        action="consent.recorded",
        request=request,
        actor=user,
        target_type="consent",
        target_id=consent.id,
        detail=json.dumps({"signer_id": signer.id, "video_allowed": payload.video_allowed}),
    )
    db.commit()
    return ConsentOut.model_validate(consent)


@router.post("/consent/{consent_id}/withdraw", response_model=ConsentOut)
def withdraw_consent(
    consent_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConsentOut:
    consent = db.get(ConsentRecord, consent_id)
    if consent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Consent not found")
    if user.id != consent.signer_id and not _can_act_for_signers(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to withdraw this consent"
        )
    if consent.withdrawn_at is None:
        consent.withdrawn_at = datetime.now(timezone.utc)
        audit.record(
            db,
            action="consent.withdrawn",
            request=request,
            actor=user,
            target_type="consent",
            target_id=consent.id,
        )
        db.commit()
    return ConsentOut.model_validate(consent)


@router.get("/consent/{signer_id}", response_model=ConsentOut)
def get_consent(
    signer_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConsentOut:
    if user.id != signer_id and not (
        user.role in {"collector", "expert", "developer"}
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to view this consent"
        )
    consent = db.scalar(
        select(ConsentRecord)
        .where(ConsentRecord.signer_id == signer_id)
        .order_by(ConsentRecord.granted_at.desc())
    )
    if consent is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Consent not found")
    return ConsentOut.model_validate(consent)


@router.post("/dataset/samples", response_model=SampleOut, status_code=status.HTTP_201_CREATED)
def create_sample(
    payload: SampleCreate,
    request: Request,
    user: User = Depends(require_permissions(Permission.DATASET_WRITE)),
    db: Session = Depends(get_db),
) -> SampleOut:
    signer = db.get(User, payload.signer_id)
    if signer is None or signer.role != "signer":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Signer account not found"
        )

    consent = db.scalar(
        select(ConsentRecord).where(
            ConsentRecord.signer_id == signer.id, ConsentRecord.withdrawn_at.is_(None)
        )
    )
    if consent is None:
        audit.record(
            db,
            action="dataset.sample.blocked_no_consent",
            request=request,
            actor=user,
            outcome="denied",
            detail=json.dumps({"signer_id": signer.id}),
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No active consent record. Recording is blocked.",
        )
    if payload.has_video and not consent.video_allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This signer did not consent to video storage",
        )

    sentence = db.get(VocabularyEntry, payload.sentence_id)
    if sentence is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Sentence not found"
        )

    sample = DatasetSample(
        sentence_id=sentence.id,
        signer_id=signer.id,
        consent_id=consent.id,
        duration_ms=payload.duration_ms,
        landmark_file=payload.landmark_file,
        has_video=payload.has_video,
        quality_status=payload.quality_status,
    )
    db.add(sample)
    db.flush()
    audit.record(
        db,
        action="dataset.sample.created",
        request=request,
        actor=user,
        target_type="dataset_sample",
        target_id=sample.id,
        detail=json.dumps(
            {"sentence": sentence.sentence_code, "signer_id": signer.id, "has_video": payload.has_video}
        ),
    )
    db.commit()
    return SampleOut.model_validate(sample)


@router.get("/dataset/samples", response_model=list[SampleOut])
def list_samples(
    signer_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: User = Depends(require_permissions(Permission.DATASET_READ)),
    db: Session = Depends(get_db),
) -> list[SampleOut]:
    stmt = select(DatasetSample).order_by(DatasetSample.captured_at.desc())
    if signer_id:
        stmt = stmt.where(DatasetSample.signer_id == signer_id)
    rows = db.scalars(stmt.limit(limit).offset(offset)).all()
    return [SampleOut.model_validate(row) for row in rows]
