from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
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
                retry = limiter.hit(
                    f"default:{ip}", settings.rate_limit_default, settings.rate_limit_window
                )
                if retry:
                    response = JSONResponse(
                        {"detail": "Rate limit exceeded. Please slow down."},
                        status_code=429,
                        headers={"Retry-After": str(retry)},
                    )
                    await response(scope, receive, send)
                    return
        await self.app(scope, receive, send)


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
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)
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
