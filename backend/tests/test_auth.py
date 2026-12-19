from __future__ import annotations

import time

from conftest import (  # noqa: F401
    DEMO_PASSWORD,
    DEVELOPER_PASSWORD,
    STRONG_PASSWORD,
    csrf_headers,
    login,
    register,
    register_and_login,
    unique_email,
)

from app.schemas import password_problems


def test_password_policy_rejects_weak_and_accepts_strong():
    weak = password_problems("short")
    assert len(weak) >= 4
    assert any("too common" in p for p in password_problems("Password123!"))
    assert any("email" in p for p in password_problems("Alice-Str0ng!2026", email="alice@example.test"))
    assert any("name" in p for p in password_problems("Maria-Str0ng!2026", name="Maria Zahoor"))
    assert password_problems(STRONG_PASSWORD, email="user@example.test", name="Test User") == []


def test_register_validates_policy_and_duplicates(client):
    email = unique_email("reg")
    weak = register(client, email, password="Password123!")
    assert weak.status_code == 422
    assert weak.json()["detail"]["problems"]

    created = register(client, email)
    assert created.status_code == 201
    body = created.json()
    assert body["email"] == email
    assert body["role"] == "signer"
    assert "password" not in body and "password_hash" not in body

    duplicate = register(client, email)
    assert duplicate.status_code == 409


def test_public_registration_cannot_self_assign_privileged_role(client):
    email = unique_email("privesc")
    response = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "password": STRONG_PASSWORD,
            "full_name": "Priv Escalation",
            "role": "developer",
        },
    )
    assert response.status_code == 422


def test_login_me_and_token_tampering(client):
    email, headers = register_and_login(client)
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == email

    bad_password, _ = login(client, email, "Definitely-Wrong-Pass!9")
    assert bad_password.status_code == 401
    assert bad_password.json()["detail"] == "Invalid email or password"

    unknown, _ = login(client, unique_email("ghost"), STRONG_PASSWORD)
    assert unknown.status_code == 401
    assert unknown.json()["detail"] == "Invalid email or password"

    tampered = headers["Authorization"][:-3] + "abc"
    assert client.get("/api/auth/me", headers={"Authorization": tampered}).status_code == 401
    assert client.get("/api/auth/me").status_code == 401


def test_cookie_flags_on_login(client):
    email = unique_email("cookie")
    register(client, email)
    response, _ = login(client, email, STRONG_PASSWORD)
    assert response.status_code == 200
    cookies = response.headers.get_list("set-cookie")
    refresh = next(c for c in cookies if c.startswith("psl2s_refresh="))
    csrf = next(c for c in cookies if c.startswith("psl2s_csrf="))
    assert "HttpOnly" in refresh
    assert "SameSite=lax" in refresh
    assert "Path=/api/auth" in refresh
    assert "HttpOnly" not in csrf


def test_refresh_requires_csrf(client):
    email = unique_email("csrf")
    register(client, email)
    response, _ = login(client, email, STRONG_PASSWORD)
    assert response.status_code == 200

    no_csrf = client.post("/api/auth/refresh")
    assert no_csrf.status_code == 403

    wrong = client.post("/api/auth/refresh", headers={"X-CSRF-Token": "wrong"})
    assert wrong.status_code == 403


def test_refresh_rotation_and_reuse_detection(client):
    email = unique_email("rotate")
    register(client, email)
    login(client, email, STRONG_PASSWORD)

    first_refresh = client.cookies.get("psl2s_refresh")
    assert first_refresh

    rotated = client.post("/api/auth/refresh", headers=csrf_headers(client))
    assert rotated.status_code == 200
    second_refresh = client.cookies.get("psl2s_refresh")
    assert second_refresh and second_refresh != first_refresh

    # Replaying the old, already-rotated token must revoke the whole family.
    client.cookies.set("psl2s_refresh", first_refresh, path="/api/auth")
    reused = client.post("/api/auth/refresh", headers=csrf_headers(client))
    assert reused.status_code == 401
    assert "reuse" in reused.json()["detail"].lower()

    # The legitimately rotated token is now revoked too.
    client.cookies.set("psl2s_refresh", second_refresh, path="/api/auth")
    after = client.post("/api/auth/refresh", headers=csrf_headers(client))
    assert after.status_code == 401


def test_password_change_revokes_old_access_tokens(client):
    email, headers = register_and_login(client, prefix="pwdchange")
    new_password = "N3w-Unique-Pass!2026"
    changed = client.post(
        "/api/auth/change-password",
        headers=headers,
        json={"current_password": STRONG_PASSWORD, "new_password": new_password},
    )
    assert changed.status_code == 200, changed.text
    new_headers = {"Authorization": f"Bearer {changed.json()['access_token']}"}
    assert client.get("/api/auth/me", headers=new_headers).status_code == 200
    # Access token issued before the change is now rejected.
    assert client.get("/api/auth/me", headers=headers).status_code == 401

    reused = client.post(
        "/api/auth/change-password",
        headers=new_headers,
        json={"current_password": new_password, "new_password": STRONG_PASSWORD},
    )
    assert reused.status_code == 422


def test_logout_and_sessions_listing(client):
    email, headers = register_and_login(client, prefix="sessions")
    sessions = client.get("/api/auth/sessions", headers=headers)
    assert sessions.status_code == 200
    assert len(sessions.json()) >= 1

    logout = client.post("/api/auth/logout", headers=csrf_headers(client))
    assert logout.status_code == 200
    after_logout = client.post("/api/auth/refresh", headers=csrf_headers(client))
    assert after_logout.status_code in (401, 403)
