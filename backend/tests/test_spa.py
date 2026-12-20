from __future__ import annotations

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import create_app


def test_single_origin_spa_serving_and_render_host(tmp_path, monkeypatch):
    dist = tmp_path / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text(
        "<!doctype html><div id='root'></div>", encoding="utf-8"
    )
    (assets / "app-abc123.js").write_text("console.log('psl2speech');", encoding="utf-8")
    (dist / "psl-demo.png").write_bytes(b"\x89PNG\r\n\x1a\n")

    monkeypatch.setenv("FRONTEND_DIST", str(dist))
    monkeypatch.setenv("RENDER_EXTERNAL_HOSTNAME", "psl2speech.onrender.com")
    monkeypatch.setenv("VERCEL", "1")
    get_settings.cache_clear()
    try:
        app = create_app()
        with TestClient(app) as client:
            root = client.get("/")
            assert root.status_code == 200
            assert "id='root'" in root.text
            assert root.headers["Cache-Control"] == "no-cache"
            assert "fonts.googleapis.com" in root.headers["Content-Security-Policy"]
            assert "fonts.gstatic.com" in root.headers["Content-Security-Policy"]

            # Client-side routes fall back to the SPA shell.
            for route in ("/dashboard", "/live", "/login"):
                deep = client.get(route)
                assert deep.status_code == 200
                assert "id='root'" in deep.text

            # Built assets and public files are served with their own content.
            asset = client.get("/assets/app-abc123.js")
            assert asset.status_code == 200
            assert "console.log" in asset.text
            still = client.get("/psl-demo.png")
            assert still.status_code == 200
            assert still.content == b"\x89PNG\r\n\x1a\n"

            # Unknown API routes and missing hashed assets must stay 404s.
            api_missing = client.get("/api/does-not-exist")
            assert api_missing.status_code == 404
            assert "id='root'" not in api_missing.text
            missing_asset = client.get("/assets/missing.js")
            assert missing_asset.status_code == 404

            # API still works on the same origin and trusts Render/Vercel platform hostnames.
            health = client.get(
                "/api/health", headers={"host": "psl2speech.onrender.com"}
            )
            assert health.status_code == 200
            assert health.json()["database"] == "ok"

            vercel_host = client.get(
                "/api/health", headers={"host": "psl2speech-abc123.vercel.app"}
            )
            assert vercel_host.status_code == 200
            assert vercel_host.json()["database"] == "ok"
    finally:
        get_settings.cache_clear()


def test_vercel_platform_defaults(monkeypatch):
    from app.config import Settings

    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("DATABASE_URL", raising=False)
    settings = Settings(_env_file=None)
    assert settings.database_url == "sqlite:////tmp/psl2speech.db"

    # An explicit DATABASE_URL wins over the platform default.
    monkeypatch.setenv("DATABASE_URL", "sqlite:///./custom.db")
    assert Settings(_env_file=None).database_url == "sqlite:///./custom.db"
