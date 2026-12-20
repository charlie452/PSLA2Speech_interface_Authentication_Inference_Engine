from __future__ import annotations

from conftest import register_and_login

from app.services import psl_engine

SENTENCE = {
    "valid": True,
    "frame": "report(i,sick,[help],doctor)",
    "en": "I am sick and need the doctor's help.",
    "ur": "میں بیمار ہوں اور مجھے ڈاکٹر کی مدد چاہیے۔",
    "words": ["i", "sick", "doctor", "help"],
    "unused": [],
    "ignored": [],
    "warnings": [],
    "reranked": False,
}


def _start_session(client, headers, threshold=0.7):
    response = client.post(
        "/api/live-sessions",
        json={"model_version": "engine-test", "confidence_threshold": threshold},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_inference_status_and_interpret(client, monkeypatch):
    calls = []

    def fake_request(method, path, payload=None, **kwargs):
        calls.append((method, path, payload))
        if path == "/health":
            return {"status": "ok"}
        if path == "/vocabulary":
            return {"words": [{"word": "sick", "urdu": "بیمار", "domain": "hospital"}]}
        if path == "/interpret":
            return {**SENTENCE, "coh": 1.0}
        if path == "/sentence":
            return SENTENCE
        raise AssertionError(f"unexpected engine call {path}")

    monkeypatch.setattr(psl_engine, "_request", fake_request)
    _, headers = register_and_login(client, prefix="infra")

    status = client.get("/api/inference/status", headers=headers)
    assert status.status_code == 200
    body = status.json()
    assert body["available"] is True
    assert body["words"] == ["sick"]
    assert body["labels"]["sick"]["urdu"] == "بیمار"

    interpreted = client.post(
        "/api/inference/interpret", json={"words": ["I", "Sick"]}, headers=headers
    )
    assert interpreted.status_code == 200
    assert interpreted.json()["en"] == SENTENCE["en"]
    assert calls[-1] == ("POST", "/interpret", {"words": ["i", "sick"]})

    sentence = client.post(
        "/api/inference/sentence",
        json={"candidates": [[{"word": " SICK ", "prob": 0.9}]], "use_krr": True},
        headers=headers,
    )
    assert sentence.status_code == 200
    assert sentence.json()["ur"] == SENTENCE["ur"]
    assert calls[-1] == (
        "POST",
        "/sentence",
        {"candidates": [[{"word": "sick", "prob": 0.9}]], "use_krr": True},
    )


def test_inference_requires_authentication(client):
    assert client.get("/api/inference/status").status_code == 401
    assert client.post("/api/inference/interpret", json={"words": ["sick"]}).status_code == 401
    assert (
        client.post(
            "/api/inference/sentence",
            json={"candidates": [[{"word": "sick", "prob": 0.9}]]},
        ).status_code
        == 401
    )


def test_engine_offline_is_reported_cleanly(client, monkeypatch):
    def offline(*args, **kwargs):
        raise psl_engine.EngineError("The inference engine is not reachable.")

    monkeypatch.setattr(psl_engine, "_request", offline)
    _, headers = register_and_login(client, prefix="offline")

    status = client.get("/api/inference/status", headers=headers).json()
    assert status["available"] is False
    assert "not reachable" in status["error"]

    response = client.post(
        "/api/inference/interpret", json={"words": ["sick"]}, headers=headers
    )
    assert response.status_code == 503
    assert "not reachable" in response.json()["detail"]


def test_recognize_with_engine_enforces_fr08_and_stores_sentence(client, monkeypatch):
    _, headers = register_and_login(client, prefix="engine")
    session = _start_session(client, headers, threshold=0.7)
    calls = []

    def fake_sentence(candidates, use_krr=True):
        calls.append((candidates, use_krr))
        return SENTENCE

    monkeypatch.setattr(psl_engine, "best_sentence", fake_sentence)

    accepted = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={
            "candidates": [
                [{"word": "i", "prob": 0.92}],
                [{"word": "sick", "prob": 0.88}, {"word": "pain", "prob": 0.11}],
                [{"word": "doctor", "prob": 0.81}],
                [{"word": "help", "prob": 0.77}],
            ],
            "spoken": True,
        },
        headers=headers,
    )
    assert accepted.status_code == 201, accepted.text
    body = accepted.json()
    assert body["outcome"] == "accepted"
    assert body["gloss_output"] == "I|SICK|DOCTOR|HELP"
    assert body["urdu_text"] == SENTENCE["ur"]
    assert body["english_text"] == SENTENCE["en"]
    assert body["spoken"] is True
    assert body["valid"] is True
    assert "krr+sentence" in body["timings"]
    assert calls[-1][1] is True

    low = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={"candidates": [[{"word": "i", "prob": 0.45}]], "spoken": True},
        headers=headers,
    )
    assert low.status_code == 201
    assert low.json()["outcome"] == "low_confidence"
    assert low.json()["urdu_text"] is None
    assert low.json()["english_text"] is None
    assert low.json()["spoken"] is False

    monkeypatch.setattr(
        psl_engine,
        "best_sentence",
        lambda candidates, use_krr=True: {**SENTENCE, "valid": False, "words": ["i"], "ur": "", "en": ""},
    )
    no_sentence = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={"candidates": [[{"word": "i", "prob": 0.9}]], "spoken": True},
        headers=headers,
    )
    assert no_sentence.status_code == 201
    assert no_sentence.json()["outcome"] == "out_of_vocabulary"
    assert no_sentence.json()["urdu_text"] is None
    assert no_sentence.json()["english_text"] is None
    assert no_sentence.json()["spoken"] is False

    monkeypatch.setattr(
        psl_engine,
        "best_sentence",
        lambda candidates, use_krr=True: {**SENTENCE, "valid": False, "words": [], "ur": "", "en": ""},
    )
    oov = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={"candidates": [[{"word": "i", "prob": 0.9}]]},
        headers=headers,
    )
    assert oov.status_code == 201
    assert oov.json()["outcome"] == "out_of_vocabulary"
    assert oov.json()["urdu_text"] is None
    assert oov.json()["gloss_output"] is None

    transcript = client.get(
        f"/api/live-sessions/{session['id']}/transcript", headers=headers
    ).json()
    assert [row["outcome"] for row in transcript["events"]] == [
        "accepted",
        "low_confidence",
        "out_of_vocabulary",
        "out_of_vocabulary",
    ]
    assert transcript["events"][0]["urdu_text"] == SENTENCE["ur"]
    assert transcript["events"][0]["spoken"] is True
    assert transcript["events"][1]["urdu_text"] is None
    assert transcript["events"][1]["spoken"] is False


def test_recognize_with_engine_requires_running_session_and_reports_outage(client, monkeypatch):
    _, headers = register_and_login(client, prefix="engineerr")
    session = _start_session(client, headers)

    def offline(*args, **kwargs):
        raise psl_engine.EngineError("The inference engine is not reachable.")

    monkeypatch.setattr(psl_engine, "best_sentence", offline)
    failed = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={"candidates": [[{"word": "sick", "prob": 0.9}]]},
        headers=headers,
    )
    assert failed.status_code == 503
    transcript = client.get(f"/api/live-sessions/{session['id']}/transcript", headers=headers).json()
    assert transcript["events"] == []

    client.post(f"/api/live-sessions/{session['id']}/stop", headers=headers)
    stopped = client.post(
        f"/api/live-sessions/{session['id']}/recognize",
        json={"candidates": [[{"word": "sick", "prob": 0.9}]]},
        headers=headers,
    )
    assert stopped.status_code == 409


def test_realtime_frame_forwards_to_engine_and_sanitises(client, monkeypatch):
    _, headers = register_and_login(client, prefix="liveack")
    session = _start_session(client, headers, threshold=0.7)
    calls = []

    def fake_frame(stream_id, image):
        calls.append((stream_id, image))
        return {
            "signing": True,
            "active": True,
            "detected": [
                {"word": "SICK", "prob": 0.91234},
                {"word": "pain", "prob": 0.05},
                {"word": "bad word!", "prob": 0.5},
                {"word": "i", "prob": 0.9},
            ],
        }

    monkeypatch.setattr(psl_engine, "realtime_frame", fake_frame)
    image = "data:image/jpeg;base64," + "A" * 40
    response = client.post(
        f"/api/live-sessions/{session['id']}/realtime/frame",
        json={"image": image},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json() == {
        "signing": True,
        "active": True,
        "detected": [
            {"word": "sick", "prob": 0.91234},
            {"word": "pain", "prob": 0.05},
            {"word": "i", "prob": 0.9},
        ],
    }
    assert calls == [(session["id"], image)]

    # Resetting the stream is best-effort and needs an owned session.
    resets = []
    monkeypatch.setattr(psl_engine, "realtime_reset", lambda stream_id: resets.append(stream_id) or {})
    reset = client.post(f"/api/live-sessions/{session['id']}/realtime/reset", headers=headers)
    assert reset.status_code == 200
    assert resets == [session["id"]]


def test_realtime_frame_requires_running_session_auth_and_engine(client, monkeypatch):
    _, headers = register_and_login(client, prefix="livefail")
    session = _start_session(client, headers)
    image = "data:image/jpeg;base64," + "A" * 40

    assert (
        client.post(
            f"/api/live-sessions/{session['id']}/realtime/frame", json={"image": image}
        ).status_code
        == 401
    )

    def offline(*args, **kwargs):
        raise psl_engine.EngineError("Real-time sign detection needs the engine's ML packages.")

    monkeypatch.setattr(psl_engine, "realtime_frame", offline)
    failed = client.post(
        f"/api/live-sessions/{session['id']}/realtime/frame",
        json={"image": image},
        headers=headers,
    )
    assert failed.status_code == 503
    assert "ML packages" in failed.json()["detail"]

    invalid = client.post(
        f"/api/live-sessions/{session['id']}/realtime/frame",
        json={"image": "short"},
        headers=headers,
    )
    assert invalid.status_code == 422

    client.post(f"/api/live-sessions/{session['id']}/stop", headers=headers)
    stopped = client.post(
        f"/api/live-sessions/{session['id']}/realtime/frame",
        json={"image": image},
        headers=headers,
    )
    assert stopped.status_code == 409
