from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .config import get_settings
from .database import Base, SessionLocal, apply_lightweight_migrations, engine
from .routers import audit, auth, dataset, inference, live, meta, public, users, vocabulary
from .security.headers import SecurityHeadersMiddleware
from .security.rate_limit import limiter
from .seed import backfill_vocabulary, seed_database

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("psl2speech")

MAX_BODY_BYTES = 2 * 1024 * 1024


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    settings.validate_runtime()
    Base.metadata.create_all(bind=engine)
    apply_lightweight_migrations(engine)
    with SessionLocal() as db:
        seed_database(db)
        backfill_vocabulary(db)
    logger.info("PSL2Speech API started in %s mode", settings.env)
    yield


class BodySizeLimitMiddleware:
    """Reject oversized request bodies before they reach the application."""

    def __init__(self, app):  # type: ignore[no-untyped-def]
        self.app = app

    async def __call__(self, scope, receive, send):  # type: ignore[no-untyped-def]
        if scope["type"] == "http":
            headers = dict(scope.get("headers") or [])
            length = headers.get(b"content-length")
            if length is not None:
                try:
                    if int(length) > MAX_BODY_BYTES:
                        response = JSONResponse(
                            {"detail": "Request body too large"}, status_code=413
                        )
                        await response(scope, receive, send)
                        return
                except ValueError:
                    pass
        await self.app(scope, receive, send)


class DefaultRateLimitMiddleware:
    """Broad per-IP throttle; auth routes add stricter buckets of their own."""

    def __init__(self, app):  # type: ignore[no-untyped-def]
        self.app = app

    async def __call__(self, scope, receive, send):  # type: ignore[no-untyped-def]
        if scope["type"] == "http" and scope.get("method") != "OPTIONS":
            path = scope.get("path", "")
            settings = get_settings()
            if path.startswith(settings.api_prefix) and not path.endswith("/health"):
                client = scope.get("client")
                ip = client[0] if client else "unknown"
                if path.endswith("/realtime/frame"):
                    bucket, limit = f"realtime:{ip}", settings.rate_limit_realtime
                else:
                    bucket, limit = f"default:{ip}", settings.rate_limit_default
                retry = limiter.hit(bucket, limit, settings.rate_limit_window)
                if retry:
                    response = JSONResponse(
                        {"detail": "Rate limit exceeded. Please slow down."},
                        status_code=429,
                        headers={"Retry-After": str(retry)},
                    )
                    await response(scope, receive, send)
                    return
        await self.app(scope, receive, send)


def _frontend_directory(settings) -> Path | None:  # type: ignore[no-untyped-def]
    """Return the built SPA directory when it contains an index.html."""
    if settings.frontend_dist:
        candidate = Path(settings.frontend_dist).expanduser()
    else:
        candidate = Path(__file__).resolve().parents[2] / "frontend" / "dist"
    try:
        candidate = candidate.resolve()
    except OSError:
        return None
    return candidate if (candidate / "index.html").is_file() else None


def _index_response(frontend_dir: Path) -> FileResponse:
    # The HTML shell references hashed assets; never cache it so deployments update immediately.
    return FileResponse(frontend_dir / "index.html", headers={"Cache-Control": "no-cache"})


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        description=(
            "Secure backend for PSL2Speech: sentence-level Pakistani Sign Language "
            "recognition with Urdu text and speech. Implements JWT + rotating refresh "
            "tokens, TOTP two-factor authentication, RBAC for the five SRS actors, "
            "lockout, rate limiting, audit logging and consent-gated dataset storage."
        ),
        lifespan=lifespan,
        docs_url=f"{settings.api_prefix}/docs" if settings.docs_enabled else None,
        redoc_url=None,
        openapi_url=f"{settings.api_prefix}/openapi.json" if settings.docs_enabled else None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Request-ID"],
        expose_headers=["X-Request-ID", "Retry-After"],
        max_age=600,
    )
    allowed_hosts = list(settings.allowed_hosts)
    if settings.render_external_hostname and settings.render_external_hostname not in allowed_hosts:
        allowed_hosts.append(settings.render_external_hostname)
    if os.environ.get("VERCEL") and "*.vercel.app" not in allowed_hosts:
        # Production and preview deployment hostnames (project-*.vercel.app).
        allowed_hosts.append("*.vercel.app")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)
    app.add_middleware(DefaultRateLimitMiddleware)
    app.add_middleware(BodySizeLimitMiddleware)
    app.add_middleware(SecurityHeadersMiddleware)

    prefix = settings.api_prefix
    app.include_router(meta.router, prefix=prefix)
    app.include_router(public.router, prefix=prefix)
    app.include_router(auth.router, prefix=prefix)
    app.include_router(users.router, prefix=prefix)
    app.include_router(audit.router, prefix=prefix)
    app.include_router(vocabulary.router, prefix=prefix)
    app.include_router(dataset.router, prefix=prefix)
    app.include_router(live.router, prefix=prefix)
    app.include_router(inference.router, prefix=prefix)

    frontend_dir = _frontend_directory(settings)
    if frontend_dir is not None:
        assets_dir = frontend_dir / "assets"
        if assets_dir.is_dir():
            app.mount(
                "/assets",
                StaticFiles(directory=str(assets_dir)),
                name="frontend-assets",
            )

        @app.get("/", include_in_schema=False)
        def frontend_root() -> FileResponse:
            return _index_response(frontend_dir)

        api_slug = settings.api_prefix.strip("/")

        @app.get("/{full_path:path}", include_in_schema=False)
        def frontend_fallback(full_path: str) -> FileResponse:
            # Never let unknown API paths fall through to the SPA shell.
            if api_slug and full_path.split("/", 1)[0] == api_slug:
                raise HTTPException(status_code=404, detail="Not Found")
            if full_path:
                candidate = (frontend_dir / full_path).resolve()
                try:
                    candidate.relative_to(frontend_dir)
                except ValueError as exc:
                    raise HTTPException(status_code=404, detail="Not Found") from exc
                if candidate.is_file():
                    return FileResponse(candidate)
                # Missing files (e.g. a stale hashed asset) should 404 instead of returning HTML.
                if Path(full_path).suffix:
                    raise HTTPException(status_code=404, detail="Not Found")
            return _index_response(frontend_dir)

    else:

        @app.get("/", include_in_schema=False)
        def root() -> dict:
            return {
                "service": settings.app_name,
                "version": "1.0.0",
                "docs": f"{prefix}/docs" if settings.docs_enabled else None,
                "health": f"{prefix}/health",
            }

    return app


app = create_app()
