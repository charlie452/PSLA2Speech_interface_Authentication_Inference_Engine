from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from ..schemas import EngineInterpretRequest, EngineSentenceRequest
from ..security.deps import get_current_user
from ..services import psl_engine

router = APIRouter(prefix="/inference", tags=["Inference engine"])


@router.get("/status", response_model=dict)
def inference_status(_: object = Depends(get_current_user)) -> dict:
    """Report whether the PSL prototype KRR engine is reachable and which words it knows."""
    return psl_engine.engine_status()


@router.get("/vocabulary", response_model=dict)
def inference_vocabulary(_: object = Depends(get_current_user)) -> dict:
    snapshot = psl_engine.engine_status()
    if not snapshot["available"]:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=snapshot.get("error") or "The inference engine is unavailable.",
        )
    return {"words": snapshot["words"], "labels": snapshot["labels"]}


@router.post("/interpret", response_model=dict)
def inference_interpret(
    payload: EngineInterpretRequest, _: object = Depends(get_current_user)
) -> dict:
    """Turn a sequence of recognised word ids into English + Urdu via the Prolog KRR engine."""
    try:
        return psl_engine.interpret_words(payload.words)
    except psl_engine.EngineError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


@router.post("/sentence", response_model=dict)
def inference_sentence(
    payload: EngineSentenceRequest, _: object = Depends(get_current_user)
) -> dict:
    """Re-rank recognizer top-k candidates with KRR and build the best sentence."""
    candidates = [[c.model_dump() for c in position] for position in payload.candidates]
    try:
        return psl_engine.best_sentence(candidates, payload.use_krr)
    except psl_engine.EngineError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))
