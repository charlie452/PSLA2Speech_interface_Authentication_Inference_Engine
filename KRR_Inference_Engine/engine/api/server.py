"""KRR sentence service for PSL2Speech.

Run from the engine project root:
    python -m uvicorn api.server:app --host 127.0.0.1 --port 8100

Optional: set PSL_API_KEY to require the X-API-Key header.
"""
from __future__ import annotations

import hmac
import logging
import os
import pathlib
import sys
from typing import Annotated, List, Optional

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import krr_engine as K
from config import IDS, URDU
from live_recognizer import LiveRecognizer, RecognizerUnavailable

logging.basicConfig(level=logging.INFO)
API_KEY = os.getenv("PSL_API_KEY", "")

# Domain labels kept in step with krr/psl_kb.pl (used only by the engine panel UI).
_DOMAINS = {
    "medical": ["doctor", "hospital", "patient", "medicine", "pain", "sick", "emergency"],
    "school": ["school", "teacher", "student", "book", "pen", "exam", "result", "classroom"],
    "general": ["i", "you", "today", "what", "help", "water", "salam", "thanks", "ok", "goodbye"],
}
DOMAIN = {word: domain for domain, words in _DOMAINS.items() for word in words}


def auth(x_api_key: Optional[str] = Header(default=None)):
    if API_KEY and not hmac.compare_digest(x_api_key or "", API_KEY):
        raise HTTPException(401, "invalid or missing API key")


class Cand(BaseModel):
    word: str = Field(max_length=32)
    prob: float = Field(ge=0, le=1)


Position = Annotated[List[Cand], Field(min_length=1, max_length=10)]


class SentenceReq(BaseModel):
    candidates: Annotated[List[Position], Field(min_length=1, max_length=8)]
    use_krr: bool = True


class WordsReq(BaseModel):
    words: Annotated[List[str], Field(min_length=1, max_length=8)]


class FrameReq(BaseModel):
    stream_id: str = Field(min_length=1, max_length=128)
    image: str = Field(min_length=16, max_length=4_000_000)


class ResetReq(BaseModel):
    stream_id: str = Field(min_length=1, max_length=128)


_recognizer: Optional[LiveRecognizer] = None


def recognizer() -> LiveRecognizer:
    global _recognizer
    if _recognizer is None:
        _recognizer = LiveRecognizer()
    return _recognizer


app = FastAPI(title="PSL KRR service", version="1.0")


@app.exception_handler(K.KRRError)
async def krr_error(_: Request, e: K.KRRError):
    logging.error("KRR failure: %s", e)
    return JSONResponse(status_code=503, content={"detail": "KRR engine unavailable"})


@app.get("/health")
def health():
    if not K.healthy():
        raise HTTPException(503, "KRR engine unavailable")
    return {"status": "ok"}


@app.get("/vocab")
def vocab():
    return {"words": K.vocab()}


@app.get("/vocabulary")
def vocabulary():
    """Word ids with their Urdu label and domain (used by the web app's engine panel)."""
    return {
        "words": [
            {"word": word, "urdu": URDU.get(word, ""), "domain": DOMAIN.get(word, "general")}
            for word in IDS
        ]
    }


@app.post("/sentence", dependencies=[Depends(auth)])
def sentence(r: SentenceReq):
    return K.best_sentence(
        [[(c.word, c.prob) for c in pos] for pos in r.candidates], r.use_krr
    )


@app.post("/interpret", dependencies=[Depends(auth)])
def interpret(r: WordsReq):
    return K.interpret(r.words)


@app.post("/realtime/frame", dependencies=[Depends(auth)])
def realtime_frame(r: FrameReq):
    """Classify one webcam frame; a completed sign returns its top-3 candidate words."""
    try:
        return recognizer().process(r.stream_id, r.image)
    except RecognizerUnavailable as exc:
        raise HTTPException(503, str(exc))
    except ValueError as exc:
        raise HTTPException(422, str(exc))


@app.post("/realtime/reset", dependencies=[Depends(auth)])
def realtime_reset(r: ResetReq):
    recognizer().reset(r.stream_id)
    return {"status": "ok"}
