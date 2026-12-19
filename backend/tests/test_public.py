from __future__ import annotations

from conftest import demo_login

from app.services import tts

PUBLIC_FIELDS = {
    "id",
    "sentence_code",
    "glosses",
    "urdu_text",
    "roman_text",
    "english_text",
    "quick_talk_rank",
    "domain",
}


def test_public_vocabulary_is_readable_without_login(client):
    response = client.get("/api/public/vocabulary")
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) >= 6
    assert all(set(row) == PUBLIC_FIELDS for row in rows)

    quick = sorted(
        (row for row in rows if row["quick_talk_rank"]),
        key=lambda row: row["quick_talk_rank"],
    )
    assert [row["quick_talk_rank"] for row in quick] == [1, 2, 3, 4, 5, 6]
    assert [row["english_text"] for row in quick] == [
        "Assalam-o-Alaikum",
        "Thank You",
        "Need Help?",
        "Water",
        "Okay / All good",
        "Goodbye",
    ]
    assert [row["urdu_text"] for row in quick] == [
        "السلام علیکم",
        "شکریہ",
        "مدد چاہیے؟",
        "پانی",
        "ٹھیک ہے",
        "خدا حافظ",
    ]


def test_public_vocabulary_only_exposes_verified_entries(client):
    codes = {row["sentence_code"] for row in client.get("/api/public/vocabulary").json()}
    # Pending demo sentences stay behind authentication.
    assert "GREET_03" not in codes
    assert "DIR_02" not in codes

    collector = demo_login(client, "collector")
    expert = demo_login(client, "expert")
    sentence = {
        "sentence_code": "PUBLIC_TEST_01",
        "glosses": ["GOOD", "EVENING"],
        "urdu_text": "شام بخیر",
        "roman_text": "Shaam bakhair",
        "english_text": "Good evening",
        "domain": "greetings",
    }
    created = client.post("/api/vocabulary", headers=collector, json=sentence)
    assert created.status_code == 201
    entry = created.json()
    assert entry["roman_text"] == "Shaam bakhair"
    assert entry["english_text"] == "Good evening"
    assert entry["quick_talk_rank"] is None

    before = {row["sentence_code"] for row in client.get("/api/public/vocabulary").json()}
    assert "PUBLIC_TEST_01" not in before

    verified = client.post(
        f"/api/vocabulary/{entry['id']}/verify", headers=expert, json={"decision": "verified"}
    )
    assert verified.status_code == 200
    after = {row["sentence_code"]: row for row in client.get("/api/public/vocabulary").json()}
    assert after["PUBLIC_TEST_01"]["english_text"] == "Good evening"
    assert after["PUBLIC_TEST_01"]["roman_text"] == "Shaam bakhair"


def test_public_tts_returns_mp3_and_caches(client, monkeypatch):
    tts.clear_cache()
    calls = []
    fake_audio = b"ID3" + b"\x00" * 600

    async def fake_collect(text, voice_name, rate):
        calls.append((text, voice_name, rate))
        return fake_audio

    monkeypatch.setattr(tts, "_collect_audio", fake_collect)

    response = client.post(
        "/api/public/tts",
        json={"text": "  السلام   علیکم  ", "voice": "women", "rate": 0.92},
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("audio/mpeg")
    assert response.headers["Cache-Control"] == "no-store"
    assert response.content == fake_audio
    assert calls == [("السلام علیکم", "ur-PK-UzmaNeural", "-8%")]

    # Same text/voice/rate comes from the in-memory cache.
    again = client.post(
        "/api/public/tts",
        json={"text": "السلام علیکم", "voice": "women", "rate": 0.92},
    )
    assert again.status_code == 200
    assert again.content == fake_audio
    assert len(calls) == 1

    # Different voice uses the men's neural voice.
    men = client.post(
        "/api/public/tts",
        json={"text": "السلام علیکم", "voice": "men", "rate": 1.0},
    )
    assert men.status_code == 200
    assert calls[-1] == ("السلام علیکم", "ur-PK-AsadNeural", "+0%")
    tts.clear_cache()


def test_public_tts_validates_input_and_maps_failures_to_503(client, monkeypatch):
    tts.clear_cache()
    assert client.post("/api/public/tts", json={"text": "   "}).status_code == 422
    assert client.post("/api/public/tts", json={"text": "x" * 501}).status_code == 422
    assert (
        client.post("/api/public/tts", json={"text": "شکریہ", "voice": "child"}).status_code
        == 422
    )
    assert (
        client.post("/api/public/tts", json={"text": "شکریہ", "rate": 3.0}).status_code
        == 422
    )

    async def boom(text, voice_name, rate):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr(tts, "_collect_audio", boom)
    failed = client.post("/api/public/tts", json={"text": "شکریہ"})
    assert failed.status_code == 503
    detail = failed.json()["detail"]
    assert "unavailable" in detail
    assert "Traceback" not in failed.text


def test_public_tts_rate_limit(client, monkeypatch):
    tts.clear_cache()
    settings = tts.get_settings()
    monkeypatch.setattr(settings, "rate_limit_tts", 1)

    async def fake_collect(text, voice_name, rate):
        return b"ID3" + b"\x00" * 600

    monkeypatch.setattr(tts, "_collect_audio", fake_collect)
    first = client.post("/api/public/tts", json={"text": "پانی"})
    assert first.status_code == 200
    second = client.post("/api/public/tts", json={"text": "پانی"})
    assert second.status_code == 429
    assert second.headers["Retry-After"]
    tts.clear_cache()
