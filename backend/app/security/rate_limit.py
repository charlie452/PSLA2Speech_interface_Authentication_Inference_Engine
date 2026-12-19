from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque


class SlidingWindowLimiter:
    """Thread-safe in-memory sliding-window limiter.

    Adequate for a single-process semester-project deployment; the README
    explains how to swap it for Redis when running multiple workers.
    """

    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_sweep = 0.0

    def hit(self, key: str, limit: int, window_seconds: int) -> int:
        """Register a hit. Returns 0 when allowed, else seconds until retry."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._events[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - now))
                return retry_after
            bucket.append(now)
            self._sweep(now, window_seconds)
            return 0

    def reset(self, key: str | None = None) -> None:
        with self._lock:
            if key is None:
                self._events.clear()
            else:
                self._events.pop(key, None)

    def _sweep(self, now: float, window_seconds: int) -> None:
        if now - self._last_sweep < 60:
            return
        self._last_sweep = now
        cutoff = now - window_seconds
        for key in [k for k, bucket in self._events.items() if not bucket or bucket[-1] <= cutoff]:
            self._events.pop(key, None)


limiter = SlidingWindowLimiter()
