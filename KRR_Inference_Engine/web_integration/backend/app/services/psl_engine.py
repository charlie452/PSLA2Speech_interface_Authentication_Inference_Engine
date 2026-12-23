"""HTTP client for the PSL prototype inference engine (``psl_prototype_final``).

The engine runs as its own small FastAPI service (``api.server:app`` on port 8100 by
default). It wraps the prototype's founder knowledge base written in Prolog: word
sequences are checked for coherence, re-ranked and turned into English + Urdu
sentences. Keeping it behind HTTP means the secure backend does not need PyTorch,
MediaPipe or OpenCV installed, and an unreachable engine is reported cleanly instead
of crashing the API.
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

from ..config import get_settings

logger = logging.getLogger("psl2speech.engine")


class EngineError(RuntimeError):
    """The inference engine is disabled, unreachable or returned an error."""


def _request(
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
    *,
    timeout: float | None = None,
) -> Any:
    settings = get_settings()
    if not settings.psl_engine_enabled:
        raise EngineError("The inference engine is disabled (PSL_ENGINE_ENABLED=false).")
    url = settings.psl_engine_url.rstrip("/") + path
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    if settings.psl_engine_api_key:
        headers["X-API-Key"] = settings.psl_engine_api_key
    try:
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(
            request, timeout=timeout or settings.psl_engine_timeout
        ) as response:
            raw = response.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            body = json.loads(exc.read().decode("utf-8", "replace"))
            detail = body.get("detail") if isinstance(body, dict) else str(body)
        except Exception:  # pragma: no cover - defensive parsing of a broken response
            detail = ""
        raise EngineError(
            f"The inference engine rejected the request (HTTP {exc.code})"
            + (f": {detail}" if detail else ".")
        ) from exc
    except urllib.error.URLError as exc:
        logger.warning("Inference engine unreachable at %s: %s", url, exc.reason)
        raise EngineError(
            "The inference engine is not reachable. Start it with run_engine.ps1 "
            f"(expected at {settings.psl_engine_url})."
        ) from exc
    except TimeoutError as exc:
        logger.warning("Inference engine timed out at %s", url)
        raise EngineError("The inference engine timed out.") from exc
    except (OSError, ValueError) as exc:
        logger.warning("Inference engine request failed at %s: %s", url, exc)
        raise EngineError(
            f"The inference engine URL is invalid or unreachable ({settings.psl_engine_url})."
        ) from exc
    if not raw:
        return {}
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise EngineError("The inference engine returned a non-JSON response.") from exc


def _expect_dict(value: Any, path: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise EngineError(f"The inference engine returned an unexpected response for {path}.")
    return value


def engine_status() -> dict[str, Any]:
    """Return a non-raising snapshot for the UI status panel."""
    settings = get_settings()
    base: dict[str, Any] = {
        "available": False,
        "enabled": settings.psl_engine_enabled,
        "url": settings.psl_engine_url,
        "labels": {},
        "words": [],
        "error": None,
    }
    if not settings.psl_engine_enabled:
        base["error"] = "Disabled by configuration."
        return base
    try:
        health = _expect_dict(
            _request("GET", "/health", timeout=min(3.0, settings.psl_engine_timeout)), "/health"
        )
        if health.get("status") != "ok":
            raise EngineError("The inference engine did not report a healthy status.")
        labels: dict[str, dict[str, str]] = {}
        words: list[str] = []
        try:
            vocabulary = _expect_dict(
                _request("GET", "/vocabulary", timeout=min(4.0, settings.psl_engine_timeout)),
                "/vocabulary",
            )
            for row in vocabulary.get("words", []):
                if isinstance(row, dict) and row.get("word"):
                    words.append(str(row["word"]))
                    labels[str(row["word"])] = {
                        "urdu": str(row.get("urdu") or ""),
                        "domain": str(row.get("domain") or ""),
                    }
        except EngineError:
            # Older engines only expose /vocab (ids without labels).
            vocabulary = _expect_dict(
                _request("GET", "/vocab", timeout=min(4.0, settings.psl_engine_timeout)), "/vocab"
            )
            words = [str(w) for w in vocabulary.get("words", [])]
        base.update(available=True, words=words, labels=labels)
    except EngineError as exc:
        base["error"] = str(exc)
    return base


def interpret_words(words: list[str]) -> dict[str, Any]:
    return _expect_dict(
        _request("POST", "/interpret", {"words": words}), "/interpret"
    )


def best_sentence(
    candidates: list[list[dict[str, Any]]], use_krr: bool = True
) -> dict[str, Any]:
    return _expect_dict(
        _request(
            "POST",
            "/sentence",
            {"candidates": candidates, "use_krr": bool(use_krr)},
        ),
        "/sentence",
    )


# The first frame loads MediaPipe and the classifier, which can take several seconds.
REALTIME_TIMEOUT = 30.0


def realtime_frame(stream_id: str, image: str) -> dict[str, Any]:
    timeout = max(get_settings().psl_engine_timeout, REALTIME_TIMEOUT)
    return _expect_dict(
        _request(
            "POST",
            "/realtime/frame",
            {"stream_id": stream_id, "image": image},
            timeout=timeout,
        ),
        "/realtime/frame",
    )


def realtime_reset(stream_id: str) -> dict[str, Any]:
    settings = get_settings()
    timeout = max(settings.psl_engine_timeout, REALTIME_TIMEOUT)
    return _expect_dict(
        _request(
            "POST",
            "/realtime/reset",
            {"stream_id": stream_id},
            timeout=timeout,
        ),
        "/realtime/reset",
    )
