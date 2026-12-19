"""Neural Urdu text-to-speech service.

The public translator home and live workspace ask the backend for an MP3 of
Urdu text instead of relying on whatever (often English-only) voices the
visitor's browser has installed. Synthesis uses Microsoft Edge's neural
Urdu voices through the ``edge-tts`` client:

* women -> ``ur-PK-UzmaNeural``
* men   -> ``ur-PK-AsadNeural``

The service is online and semi-trusted: it receives only the phrase text (no
user identifiers) and returns audio bytes. Results are cached in memory with a
small LRU so repeated phrase playback is instant.
"""

from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict

import edge_tts

from ..config import get_settings

logger = logging.getLogger("psl2speech.tts")

VOICE_MAP = {
    "women": "ur-PK-UzmaNeural",
    "men": "ur-PK-AsadNeural",
}

MAX_TEXT_LENGTH = 500
MAX_CACHE_ENTRIES = 64
MIN_AUDIO_BYTES = 256

_cache: "OrderedDict[tuple[str, str, int], bytes]" = OrderedDict()


class TtsError(RuntimeError):
    """Raised when neural speech cannot be produced (reported as HTTP 503)."""


def clear_cache() -> None:
    _cache.clear()


def _rate_percent(rate: float) -> int:
    try:
        value = float(rate)
    except (TypeError, ValueError):
        value = 0.95
    percent = int(round((value - 1.0) * 100))
    return max(-50, min(50, percent))


def _rate_string(percent: int) -> str:
    return f"{percent:+d}%"


async def _collect_audio(text: str, voice_name: str, rate: str) -> bytes:
    communicate = edge_tts.Communicate(text, voice_name, rate=rate)
    audio = bytearray()
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            audio.extend(chunk.get("data", b""))
    return bytes(audio)


async def synthesize_urdu(text: str, voice: str = "women", rate: float = 0.95) -> bytes:
    """Return MP3 bytes of ``text`` spoken by the selected Urdu neural voice."""
    settings = get_settings()
    if not settings.psl_tts_enabled:
        raise TtsError("Urdu speech synthesis is disabled on the server.")

    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        raise TtsError("No text was provided for speech.")
    cleaned = cleaned[:MAX_TEXT_LENGTH]
    voice_key = voice if voice in VOICE_MAP else "women"
    voice_name = VOICE_MAP[voice_key]
    rate_pct = _rate_percent(rate)
    cache_key = (voice_key, cleaned, rate_pct)

    cached = _cache.get(cache_key)
    if cached is not None:
        _cache.move_to_end(cache_key)
        return cached

    timeout = max(1.0, float(settings.psl_tts_timeout))
    try:
        audio = await asyncio.wait_for(
            _collect_audio(cleaned, voice_name, _rate_string(rate_pct)),
            timeout=timeout,
        )
    except (asyncio.TimeoutError, TimeoutError) as exc:
        logger.warning("Urdu speech synthesis timed out after %.1fs", timeout)
        raise TtsError("The Urdu speech service timed out. Please try again.") from exc
    except Exception as exc:  # noqa: BLE001 - map every provider failure to a clean 503
        logger.warning("Urdu speech synthesis failed: %s", type(exc).__name__)
        raise TtsError("The Urdu speech service is unavailable right now.") from exc

    if len(audio) < MIN_AUDIO_BYTES:
        logger.warning("Urdu speech synthesis returned no usable audio")
        raise TtsError("The Urdu speech service did not return any audio.")

    _cache[cache_key] = audio
    while len(_cache) > MAX_CACHE_ENTRIES:
        _cache.popitem(last=False)
    return audio
