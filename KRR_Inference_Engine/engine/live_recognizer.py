"""Real-time camera frame recognizer exposed by the HTTP engine.

The browser posts JPEG frames (base64) to the engine; every ``stream_id`` keeps its
own time-based segmenter, so a signed word is cut from the stream and classified
with the trained Extra-Trees model, returning the top-3 candidate words.

Heavy packages (MediaPipe, OpenCV, scikit-learn) and the model are loaded lazily on
the first frame: the KRR-only service still starts on machines that only have the
backend virtualenv, and a missing dependency is reported as a clean 503 instead of
crashing the engine at import time.
"""
from __future__ import annotations

import base64
import binascii
import threading
import time
from typing import Any

from config import T


class RecognizerUnavailable(RuntimeError):
    """Real-time classification is unavailable (ML packages or model missing/broken)."""


class TimedSegmenter:
    """Same rules as :class:`features.Segmenter`, but in seconds instead of frame counts.

    The desktop app receives ~30 fps from OpenCV; the web app sends far fewer frames
    (HTTP round-trips at ~5-10 fps), where frame-count thresholds would discard
    normal-length signs or wait seconds for a sign to end.
    """

    def __init__(
        self,
        start_s: float = 0.10,
        end_s: float = 0.27,
        min_len_s: float = 0.20,
        max_len_s: float = 5.0,
        rest_y: float = 1.1,
    ) -> None:
        self.start_s = start_s
        self.end_s = end_s
        self.min_len_s = min_len_s
        self.max_len_s = max_len_s
        self.rest_y = rest_y
        self.need_rest = False
        self.reset()

    def reset(self) -> None:
        self.frames: list[tuple[float, Any]] = []
        self.signing = False
        self.active_since: float | None = None
        self.signing_since: float | None = None
        self.idle_since: float | None = None

    def _active(self, vec: Any) -> bool:
        P = vec.reshape(48, 3)
        ys = [P[i, 1] for i in (6, 27) if abs(P[i]).sum() > 0]
        return bool(ys) and float(min(ys)) < self.rest_y

    def push(self, vec: Any, now: float) -> Any:
        act = self._active(vec)
        if self.need_rest:
            if not act:
                self.need_rest = False
            return None
        if not self.signing:
            if not act:
                self.frames = []
                self.active_since = None
                return None
            if self.active_since is None:
                self.active_since = now
            self.frames.append((now, vec))
            if now - self.active_since >= self.start_s:
                self.signing = True
                self.signing_since = now
                self.idle_since = None
            return None

        self.frames.append((now, vec))
        if act:
            self.idle_since = None
        elif self.idle_since is None:
            self.idle_since = now
        done = self.idle_since is not None and now - self.idle_since >= self.end_s
        forced = now - (self.signing_since or now) >= self.max_len_s
        if not (done or forced):
            return None

        cut = self.idle_since if (done and not forced) else None
        raw = [(t, f) for t, f in self.frames if cut is None or t < cut]
        if len(raw) < 2:
            raw = list(self.frames)
        self.reset()
        self.need_rest = forced
        if len(raw) < 2:
            return None
        if not forced and raw[-1][0] - raw[0][0] < self.min_len_s:
            return None
        import numpy as np

        arr = np.stack([f for _, f in raw]).astype(np.float32)
        if len(arr) == T:
            return arr
        idx = np.linspace(0, len(arr) - 1, T)
        lo = np.floor(idx).astype(int)
        hi = np.minimum(lo + 1, len(arr) - 1)
        w = (idx - lo)[:, None].astype(np.float32)
        return arr[lo] * (1.0 - w) + arr[hi] * w


class LiveRecognizer:
    """Per-stream live recognition state for the HTTP engine."""

    def __init__(self, stream_ttl: float = 300.0, max_side: int = 960) -> None:
        self._stream_ttl = stream_ttl
        self._max_side = max_side
        self._lock = threading.Lock()
        self._model: Any = None
        self._extractor: Any = None
        self._segmenters: dict[str, TimedSegmenter] = {}
        self._seen: dict[str, float] = {}
        self._unavailable: str | None = None

    def _load(self) -> None:
        if self._model is not None:
            return
        if self._unavailable is not None:
            raise RecognizerUnavailable(self._unavailable)
        try:
            import cv2  # noqa: F401
            import numpy as np  # noqa: F401
            from features import Extractor
            from model import load_model
        except Exception as exc:
            self._unavailable = (
                "Real-time sign detection needs the engine's ML packages (mediapipe, "
                "opencv-contrib-python, scikit-learn, numpy, joblib). Run setup.bat in "
                "psl_prototype_final/psl_prototype to install them."
            )
            raise RecognizerUnavailable(self._unavailable) from exc
        try:
            self._extractor = Extractor()
            self._model = load_model()
        except Exception as exc:
            self._unavailable = f"Real-time recognizer could not start: {exc}"
            raise RecognizerUnavailable(self._unavailable) from exc

    def _prune(self, now: float) -> None:
        cutoff = now - self._stream_ttl
        for stream_id, seen in list(self._seen.items()):
            if seen < cutoff:
                self._seen.pop(stream_id, None)
                self._segmenters.pop(stream_id, None)

    def reset(self, stream_id: str) -> None:
        with self._lock:
            self._segmenters.pop(stream_id, None)
            self._seen.pop(stream_id, None)

    def _decode(self, image: str) -> Any:
        import cv2
        import numpy as np

        text = image.strip()
        if text.startswith("data:"):
            _, _, text = text.partition(",")
        try:
            raw = base64.b64decode(text, validate=False)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("image is not valid base64") from exc
        if not raw:
            raise ValueError("image is empty")
        frame = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("image could not be decoded as JPEG or PNG")
        h, w = frame.shape[:2]
        if h < 16 or w < 16:
            raise ValueError("image is too small")
        longest = max(h, w)
        if longest > self._max_side:
            scale = self._max_side / longest
            frame = cv2.resize(frame, (max(16, int(w * scale)), max(16, int(h * scale))))
        return frame

    def process(self, stream_id: str, image: str) -> dict[str, Any]:
        stream_id = stream_id.strip()
        if not stream_id:
            raise ValueError("stream_id is required")
        with self._lock:
            self._load()
            from model import predict

            frame = self._decode(image)
            now = time.monotonic()
            self._prune(now)
            segmenter = self._segmenters.get(stream_id)
            if segmenter is None:
                segmenter = TimedSegmenter()
                self._segmenters[stream_id] = segmenter
            self._seen[stream_id] = now

            vec = self._extractor(frame)
            clip = segmenter.push(vec, now)
            active = bool(abs(vec[18:81]).sum() or abs(vec[81:]).sum())
            if clip is None:
                return {"signing": segmenter.signing, "active": active, "detected": []}
            top = predict(self._model, clip)
            return {
                "signing": segmenter.signing,
                "active": active,
                "detected": [
                    {"word": str(word), "prob": round(float(prob), 4)} for word, prob in top
                ],
            }
