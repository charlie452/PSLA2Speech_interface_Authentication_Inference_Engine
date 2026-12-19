from __future__ import annotations

from conftest import demo_login, register_and_login


def test_live_session_flow_enforces_fr08(client):
    _, signer = register_and_login(client, role="signer", prefix="live")
    _, other = register_and_login(client, role="signer", prefix="live-other")

    started = client.post(
        "/api/live-sessions", headers=signer, json={"confidence_threshold": 0.7}
    )
    assert started.status_code == 201
    session_id = started.json()["id"]
    assert started.json()["status"] == "running"

    assert client.post("/api/live-sessions", headers=signer, json={}).status_code == 409

    # Accepted outcome below threshold is rejected.
    below = client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=signer,
        json={"confidence": 0.5, "outcome": "accepted", "gloss_output": "GREET_01", "urdu_text": "السلام علیکم"},
    )
    assert below.status_code == 422

    # Low confidence must never produce speech.
    speaking = client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=signer,
        json={"confidence": 0.3, "outcome": "low_confidence", "spoken": True},
    )
    assert speaking.status_code == 422

    low = client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=signer,
        json={"confidence": 0.32, "outcome": "low_confidence", "spoken": False},
    )
    assert low.status_code == 201

    accepted = client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=signer,
        json={
            "confidence": 0.92,
            "outcome": "accepted",
            "gloss_output": "ASSALAM_O_ALAIKUM",
            "urdu_text": "السلام علیکم",
            "spoken": True,
            "timings": {"capture+landmarks": 520.0, "recognition": 310.0, "translation+tts": 480.0},
        },
    )
    assert accepted.status_code == 201

    # Another signer cannot read the transcript.
    assert client.get(f"/api/live-sessions/{session_id}/transcript", headers=other).status_code == 403

    transcript = client.get(f"/api/live-sessions/{session_id}/transcript", headers=signer)
    assert transcript.status_code == 200
    events = transcript.json()["events"]
    assert len(events) == 2
    accepted_row = next(e for e in events if e["outcome"] == "accepted")
    assert accepted_row["urdu_text"] == "السلام علیکم"
    assert accepted_row["timings"]["recognition"] == 310.0
    low_row = next(e for e in events if e["outcome"] == "low_confidence")
    assert low_row["urdu_text"] is None

    stopped = client.post(f"/api/live-sessions/{session_id}/stop", headers=signer)
    assert stopped.status_code == 200
    assert stopped.json()["status"] == "stopped"

    after_stop = client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=signer,
        json={"confidence": 0.9, "outcome": "accepted", "gloss_output": "X"},
    )
    assert after_stop.status_code == 409


def test_read_all_roles_can_review_but_not_control_sessions(client):
    _, signer = register_and_login(client, role="signer", prefix="live-read")
    started = client.post("/api/live-sessions", headers=signer, json={})
    assert started.status_code == 201
    session_id = started.json()["id"]

    listener = demo_login(client, "listener")
    expert = demo_login(client, "expert")

    listing = client.get("/api/live-sessions", headers=listener)
    assert listing.status_code == 200
    assert any(row["id"] == session_id for row in listing.json())

    transcript = client.get(f"/api/live-sessions/{session_id}/transcript", headers=listener)
    assert transcript.status_code == 200
    assert transcript.json()["session"]["id"] == session_id

    # Reviewer roles may read but must not inject events or stop someone else's session.
    assert client.post(
        f"/api/live-sessions/{session_id}/events",
        headers=expert,
        json={"confidence": 0.9, "outcome": "accepted", "gloss_output": "X"},
    ).status_code == 403
    assert client.post(f"/api/live-sessions/{session_id}/stop", headers=listener).status_code == 403
    assert client.post("/api/live-sessions", headers=expert, json={}).status_code == 403
