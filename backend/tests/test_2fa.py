from __future__ import annotations

import pyotp

from conftest import STRONG_PASSWORD, register_and_login

from app.security import totp


def test_totp_enrollment_login_replay_and_recovery(client, monkeypatch):
    state = {"step": 1000}
    monkeypatch.setattr(totp, "current_step", lambda offset=0: state["step"] + offset)

    email, headers = register_and_login(client, prefix="mfa")
    setup = client.post("/api/auth/2fa/setup", headers=headers)
    assert setup.status_code == 200
    secret = setup.json()["secret"]
    assert setup.json()["otpauth_uri"].startswith("otpauth://totp/")

    enable = client.post(
        "/api/auth/2fa/enable",
        headers=headers,
        json={"code": pyotp.TOTP(secret).at(state["step"] * 30)},
    )
    assert enable.status_code == 200, enable.text
    recovery_codes = enable.json()["recovery_codes"]
    assert len(recovery_codes) == 8

    # Password step alone no longer yields tokens.
    state["step"] = 1001
    challenge = client.post(
        "/api/auth/login", json={"email": email, "password": STRONG_PASSWORD}
    )
    assert challenge.status_code == 200
    body = challenge.json()
    assert body["mfa_required"] is True
    assert "access_token" not in body
    mfa_token = body["mfa_token"]

    wrong = client.post(
        "/api/auth/login/2fa", json={"mfa_token": mfa_token, "code": "000000"}
    )
    assert wrong.status_code == 401

    good_code = pyotp.TOTP(secret).at(state["step"] * 30)
    success = client.post(
        "/api/auth/login/2fa", json={"mfa_token": mfa_token, "code": good_code}
    )
    assert success.status_code == 200, success.text
    assert success.json()["access_token"]

    # The same code cannot be replayed.
    replay = client.post(
        "/api/auth/login/2fa", json={"mfa_token": mfa_token, "code": good_code}
    )
    assert replay.status_code == 401

    # A recovery code works exactly once.
    state["step"] = 1002
    challenge2 = client.post(
        "/api/auth/login", json={"email": email, "password": STRONG_PASSWORD}
    ).json()["mfa_token"]
    recovered = client.post(
        "/api/auth/login/2fa", json={"mfa_token": challenge2, "code": recovery_codes[0]}
    )
    assert recovered.status_code == 200
    challenge3 = client.post(
        "/api/auth/login", json={"email": email, "password": STRONG_PASSWORD}
    ).json()["mfa_token"]
    reused = client.post(
        "/api/auth/login/2fa", json={"mfa_token": challenge3, "code": recovery_codes[0]}
    )
    assert reused.status_code == 401

    # Disabling requires both the password and a fresh TOTP code.
    state["step"] = 1003
    token_headers = {"Authorization": f"Bearer {recovered.json()['access_token']}"}
    fresh_code = pyotp.TOTP(secret).at(state["step"] * 30)
    bad_disable = client.post(
        "/api/auth/2fa/disable",
        headers=token_headers,
        json={"password": "Wrong-Pass!12345", "code": fresh_code},
    )
    assert bad_disable.status_code == 400
    disabled = client.post(
        "/api/auth/2fa/disable",
        headers=token_headers,
        json={"password": STRONG_PASSWORD, "code": fresh_code},
    )
    assert disabled.status_code == 200

    final_login = client.post(
        "/api/auth/login", json={"email": email, "password": STRONG_PASSWORD}
    )
    assert final_login.status_code == 200
    assert "access_token" in final_login.json()


def test_totp_secret_is_encrypted_at_rest(client, monkeypatch):
    from app.database import SessionLocal
    from app.models import User

    state = {"step": 2000}
    monkeypatch.setattr(totp, "current_step", lambda offset=0: state["step"] + offset)
    email, headers = register_and_login(client, prefix="mfa-enc")
    setup = client.post("/api/auth/2fa/setup", headers=headers)
    secret = setup.json()["secret"]

    with SessionLocal() as db:
        user = db.query(User).filter(User.email == email).one()
        assert user.totp_secret_enc is not None
        assert secret not in user.totp_secret_enc
        assert totp.decrypt_secret(user.totp_secret_enc) == secret
