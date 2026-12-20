"""Vercel Python entrypoint.

Vercel looks for an ASGI `app` in main.py/app.py/etc. at the project root.
The FastAPI application lives in backend/app/main.py; expose it here so both
`/api/*` and the built frontend (frontend/dist) are served from one function.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))

from app.main import app  # noqa: E402,F401
