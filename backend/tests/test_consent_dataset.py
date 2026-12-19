from __future__ import annotations

from conftest import demo_login, register_and_login


def _signer_id(client, headers) -> str:
    return client.get("/api/auth/me", headers=headers).json()["id"]


def test_consent_gates_dataset_recording(client):
    collector = demo_login(client, "collector")
    _, signer = register_and_login(client, role="signer", prefix="consent-signer")
    _, other_signer = register_and_login(client, role="signer", prefix="consent-other")
    signer_id = _signer_id(client, signer)
    other_id = _signer_id(client, other_signer)

    sentences = client.get("/api/vocabulary", headers=collector)
    assert sentences.status_code == 200
    sentence_id = sentences.json()[0]["id"]

    payload = {
        "sentence_id": sentence_id,
        "signer_id": signer_id,
        "duration_ms": 1500,
        "landmark_file": "data/landmarks/test.json",
        "has_video": False,
    }

    blocked = client.post("/api/dataset/samples", headers=collector, json=payload)
    assert blocked.status_code == 403
    assert "consent" in blocked.json()["detail"].lower()

    # A signer cannot grant consent on behalf of another signer.
    cross = client.post(
        "/api/consent",
        headers=signer,
        json={"signer_id": other_id, "video_allowed": False},
    )
    assert cross.status_code == 403

    consent = client.post(
        "/api/consent",
        headers=collector,
        json={"signer_id": signer_id, "video_allowed": False},
    )
    assert consent.status_code == 201
    consent_id = consent.json()["id"]

    # Video storage needs explicit video consent.
    video_attempt = dict(payload, has_video=True)
    assert client.post("/api/dataset/samples", headers=collector, json=video_attempt).status_code == 403

    accepted = client.post("/api/dataset/samples", headers=collector, json=payload)
    assert accepted.status_code == 201
    assert accepted.json()["consent_id"] == consent_id

    # After withdrawal, recording is blocked again.
    withdrawn = client.post(f"/api/consent/{consent_id}/withdraw", headers=collector)
    assert withdrawn.status_code == 200
    assert withdrawn.json()["withdrawn_at"] is not None
    assert client.post("/api/dataset/samples", headers=collector, json=payload).status_code == 403


def test_dataset_read_requires_permission(client):
    _, signer = register_and_login(client, role="signer", prefix="ds-signer")
    collector = demo_login(client, "collector")
    assert client.get("/api/dataset/samples", headers=signer).status_code == 403
    assert client.get("/api/dataset/samples", headers=collector).status_code == 200
