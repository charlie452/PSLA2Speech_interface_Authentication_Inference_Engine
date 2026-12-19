from __future__ import annotations

from datetime import datetime, timedelta, timezone

from conftest import register, unique_email

from app.config import Settings
from app.security.passwords import hash_password, verify_dummy_password, verify_password
from app.security.rate_limit import SlidingWindowLimiter
from app.security.tokens import password_stamp


def test_security_headers_present(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    headers = response.headers
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["X-Frame-Options"] == "DENY"
    assert headers["Referrer-Policy"] == "no-referrer"
    assert "frame-ancestors 'none'" in headers["Content-Security-Policy"]
    assert "camera=(self)" in headers["Permissions-Policy"]
    assert headers["Cache-Control"] == "no-store"
    assert headers["X-Request-ID"]


def test_password_stamp_has_sub_second_resolution():
    base = datetime(2026, 1, 1, 12, 0, 0, 100_000, tzinfo=timezone.utc)
    later = base + timedelta(microseconds=1)
    assert password_stamp(later) - password_stamp(base) == 1
    # SQLite may return naive datetimes; they are interpreted as UTC.
    assert password_stamp(base.replace(tzinfo=None)) == password_stamp(base)


def test_cors_allows_only_configured_origins(client):
    preflight = client.options(
        "/api/auth/login",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert preflight.headers["access-control-allow-credentials"] == "true"

    evil = client.options(
        "/api/auth/login",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert evil.status_code == 400
    assert "access-control-allow-origin" not in evil.headers


def test_oversized_body_rejected(client):
    big = b"x" * (2 * 1024 * 1024 + 10)
    response = client.post(
        "/api/auth/login",
        content=big,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413


def test_rate_limiter_blocks_after_limit():
    limiter = SlidingWindowLimiter()
    assert limiter.hit("k", 3, 60) == 0
    assert limiter.hit("k", 3, 60) == 0
    assert limiter.hit("k", 3, 60) == 0
    assert limiter.hit("k", 3, 60) > 0
    assert limiter.hit("other", 3, 60) == 0


def test_password_hashes_are_salted_and_verifiable():
    first = hash_password("Tr0ub4dor&3-Horse")
    second = hash_password("Tr0ub4dor&3-Horse")
    assert first != second
    assert first.startswith("$argon2id$")
    assert verify_password("Tr0ub4dor&3-Horse", first)
    assert not verify_password("wrong", first)
    verify_dummy_password("anything")  # must not raise


def test_production_refuses_development_defaults():
    settings = Settings(
        env="production",
        secret_key="dev-secret-key-change-me-0123456789abcdef",
        jwt_secret="dev-jwt-secret-change-me-0123456789abcdef",
        cookie_secure=False,
    )
    try:
        settings.validate_runtime()
    except RuntimeError as exc:
        message = str(exc)
        assert "SECRET_KEY" in message
        assert "COOKIE_SECURE" in message
    else:
        raise AssertionError("production accepted development defaults")


def test_password_is_never_returned_by_api(client):
    email = unique_email("leak")
    created = register(client, email)
    assert created.status_code == 201
    assert "password" not in created.text.lower()
