from __future__ import annotations

from conftest import DEMO_EMAILS, DEVELOPER_PASSWORD, demo_login, login, register_and_login

VALID_SENTENCE = {
    "sentence_code": "RBAC_TEST_01",
    "glosses": ["HELLO", "FRIEND"],
    "urdu_text": "ہیلو دوست",
    "domain": "greetings",
}


def test_signer_cannot_write_vocabulary_and_denial_is_audited(client):
    email, signer = register_and_login(client, role="signer", prefix="rbac-signer")
    denied = client.post("/api/vocabulary", headers=signer, json=VALID_SENTENCE)
    assert denied.status_code == 403

    dev_login, dev = login(client, DEMO_EMAILS["developer"], DEVELOPER_PASSWORD)
    assert dev_login.status_code == 200
    audit = client.get(
        "/api/audit",
        headers=dev,
        params={"action": "rbac.denied", "actor_email": email},
    )
    assert audit.status_code == 200
    rows = audit.json()
    assert len(rows) == 1
    assert "vocabulary:write" in rows[0]["detail"]

    assert client.get("/api/audit", headers=signer).status_code == 403
    assert client.get("/api/users", headers=signer).status_code == 403


def test_collector_expert_vocabulary_workflow(client):
    collector = demo_login(client, "collector")
    expert = demo_login(client, "expert")
    _, signer = register_and_login(client, role="signer", prefix="rbac-s2")

    created = client.post("/api/vocabulary", headers=collector, json=VALID_SENTENCE)
    assert created.status_code == 201
    entry = created.json()
    assert entry["review_status"] == "pending"
    assert entry["glosses"] == "HELLO|FRIEND"

    # Collector cannot verify; only the PSL Expert can.
    assert client.post(
        f"/api/vocabulary/{entry['id']}/verify", headers=collector, json={"decision": "verified"}
    ).status_code == 403

    verify = client.post(
        f"/api/vocabulary/{entry['id']}/verify", headers=expert, json={"decision": "verified"}
    )
    assert verify.status_code == 200
    assert verify.json()["review_status"] == "verified"

    # Editing invalidates the verification.
    edited = client.patch(
        f"/api/vocabulary/{entry['id']}",
        headers=collector,
        json={"urdu_text": "ہیلو میرے دوست"},
    )
    assert edited.status_code == 200
    assert edited.json()["review_status"] == "pending"

    listed = client.get("/api/vocabulary", headers=signer)
    assert listed.status_code == 200
    assert any(row["sentence_code"] == "RBAC_TEST_01" for row in listed.json())


def test_listener_cannot_start_session_or_view_audit(client):
    listener = demo_login(client, "listener")
    assert client.post("/api/live-sessions", headers=listener, json={}).status_code == 403
    assert client.get("/api/audit", headers=listener).status_code == 403


def test_developer_user_management_guardrails(client):
    dev_login, dev = login(client, DEMO_EMAILS["developer"], DEVELOPER_PASSWORD)
    assert dev_login.status_code == 200
    users = client.get("/api/users", headers=dev, params={"role": "signer"})
    assert users.status_code == 200

    me = client.get("/api/auth/me", headers=dev).json()
    # The last developer cannot demote or deactivate themselves.
    assert client.patch(
        f"/api/users/{me['id']}/role", headers=dev, json={"role": "signer"}
    ).status_code == 409
    assert client.patch(
        f"/api/users/{me['id']}/status", headers=dev, json={"is_active": False}
    ).status_code == 409

    target = next(u for u in client.get("/api/users", headers=dev).json() if u["role"] == "signer")
    promoted = client.patch(
        f"/api/users/{target['id']}/role", headers=dev, json={"role": "expert"}
    )
    assert promoted.status_code == 200
    assert promoted.json()["role"] == "expert"
