from __future__ import annotations

import os
import pathlib
import sys
import uuid

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

TEST_DB = pathlib.Path(os.environ.get("PSL2S_TEST_DB", pathlib.Path(__file__).parent / "test_psl2s.db"))

# Environment must be configured before the application package is imported.
os.environ.update(
    {
        "ENV": "test",
        "DATABASE_URL": f"sqlite:///{TEST_DB.as_posix()}",
        "SECRET_KEY": "test-secret-key-0123456789abcdef0123456789abcdef",
        "JWT_SECRET": "test-jwt-secret-0123456789abcdef0123456789abcdef",
        "SEED_DEMO_DATA": "true",
        "RATE_LIMIT_LOGIN": "100",
        "RATE_LIMIT_REGISTER": "100",
        "RATE_LIMIT_MFA": "100",
        "RATE_LIMIT_TTS": "100000",
        "RATE_LIMIT_DEFAULT": "100000",
        "COOKIE_SECURE": "false",
    }
)

from fastapi.testclient import TestClient  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.database import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.security.rate_limit import limiter  # noqa: E402

get_settings.cache_clear()
Base.metadata.drop_all(bind=engine)

DEMO_PASSWORD = "Demo-Str0ng-Pass!2026"
DEMO_EMAILS = {
    "developer": "developer@psl2speech.test",
    "signer": "signer@psl2speech.test",
    "listener": "listener@psl2speech.test",
    "collector": "collector@psl2speech.test",
    "expert": "expert@psl2speech.test",
}
DEVELOPER_PASSWORD = "Demo-Str0ng-Pass!2026"
STRONG_PASSWORD = "Tr0ub4dor&3-Horse-Battery"


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _reset_limiter():
    limiter.reset()
    yield


def unique_email(prefix: str = "user") -> str:
    return f"{prefix}.{uuid.uuid4().hex[:10]}@example.test"


def register(client: TestClient, email: str, password: str = STRONG_PASSWORD, role: str = "signer", name: str = "Test User"):
    return client.post(
        "/api/auth/register",
        json={"email": email, "password": password, "role": role, "full_name": name},
    )


def login(client: TestClient, email: str, password: str):
    """Return (response, token_headers)."""
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    headers = {}
    if response.status_code == 200 and "access_token" in response.json():
        headers["Authorization"] = f"Bearer {response.json()['access_token']}"
    return response, headers


def register_and_login(client: TestClient, role: str = "signer", prefix: str = "user") -> tuple[str, dict[str, str]]:
    email = unique_email(prefix)
    created = register(client, email, role=role)
    assert created.status_code == 201, created.text
    response, headers = login(client, email, STRONG_PASSWORD)
    assert response.status_code == 200, response.text
    return email, headers


def csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("psl2s_csrf")
    return {"X-CSRF-Token": token} if token else {}


def demo_login(client: TestClient, role: str) -> dict[str, str]:
    response, headers = login(client, DEMO_EMAILS[role], DEMO_PASSWORD)
    assert response.status_code == 200, response.text
    return headers
