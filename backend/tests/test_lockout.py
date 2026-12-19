from __future__ import annotations

from conftest import STRONG_PASSWORD, login, register, unique_email


def test_account_locks_after_threshold_failures(client):
    email = unique_email("lockout")
    assert register(client, email).status_code == 201

    for _ in range(5):
        response, _ = login(client, email, "Wrong-Password!123")
        assert response.status_code == 401

    locked, _ = login(client, email, STRONG_PASSWORD)
    assert locked.status_code == 429
    assert "Retry-After" in locked.headers
    assert "locked" in locked.json()["detail"].lower()


def test_lockout_is_per_account(client):
    victim = unique_email("victim")
    other = unique_email("other")
    register(client, victim)
    register(client, other)
    for _ in range(5):
        login(client, victim, "Wrong-Password!123")
    assert login(client, victim, STRONG_PASSWORD)[0].status_code == 429
    assert login(client, other, STRONG_PASSWORD)[0].status_code == 200
