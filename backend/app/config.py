from __future__ import annotations

import os
from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables / .env.

    Every security-relevant value has a safe development default, and
    ``validate_runtime`` refuses to boot a production instance with those
    defaults still in place.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "PSL2Speech API"
    env: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api"
    database_url: str = "sqlite:///./psl2speech.db"

    # Secrets -----------------------------------------------------------------
    secret_key: str = "dev-secret-key-change-me-0123456789abcdef"
    jwt_secret: str = "dev-jwt-secret-change-me-0123456789abcdef"
    jwt_algorithm: str = "HS256"
    jwt_issuer: str = "psl2speech.api"
    jwt_audience: str = "psl2speech.web"
    totp_encryption_key: str = ""
    totp_issuer: str = "PSL2Speech"

    # Tokens ------------------------------------------------------------------
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    mfa_token_minutes: int = 5

    # Cookies -----------------------------------------------------------------
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    cookie_domain: str | None = None

    # Browser ----------------------------------------------------------------
    allowed_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"]
    )

    # Brute force -------------------------------------------------------------
    lockout_threshold: int = 5
    lockout_minutes: int = 15

    # Rate limits (requests / window seconds) --------------------------------
    rate_limit_login: int = 10
    rate_limit_register: int = 5
    rate_limit_mfa: int = 10
    rate_limit_tts: int = 60
    rate_limit_default: int = 300
    rate_limit_realtime: int = 3600
    rate_limit_window: int = 300

    # Demo seed ---------------------------------------------------------------
    seed_demo_data: bool = True
    seed_developer_email: str = "developer@psl2speech.test"
    seed_developer_password: str = ""
    seed_demo_password: str = ""

    # Host allowlist ----------------------------------------------------------
    allowed_hosts: list[str] = Field(
        default_factory=lambda: ["localhost", "127.0.0.1", "testserver"]
    )

    # Inference engine (PSL prototype KRR service) -----------------------------
    psl_engine_enabled: bool = True
    psl_engine_url: str = "http://127.0.0.1:8100"
    psl_engine_api_key: str = ""
    psl_engine_timeout: float = 10.0

    # Neural Urdu text-to-speech (online edge-tts voices: ur-PK-Uzma / Asad) ---
    psl_tts_enabled: bool = True
    psl_tts_timeout: float = 15.0

    # Misc --------------------------------------------------------------------
    require_email_verification: bool = False
    trust_proxy: bool = False
    docs_enabled: bool = True

    # Static frontend (single-origin production deployment) -------------------
    # Empty = serve ../frontend/dist automatically when it exists. Assets and
    # SPA routes are served by FastAPI, so the API, cookies and speech share one
    # origin and no CORS/cross-site cookie setup is needed.
    frontend_dist: str = ""
    # Render sets this automatically for web services; it is added to the
    # TrustedHost allowlist so httpx/host checks accept the public hostname.
    render_external_hostname: str = ""

    @field_validator("allowed_origins", "allowed_hosts", mode="before")
    @classmethod
    def _split_list(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @model_validator(mode="after")
    def _platform_defaults(self) -> "Settings":
        """Adapt defaults for read-only serverless platforms (Vercel).

        Vercel functions only have a writable /tmp directory, so the default
        relative SQLite path would fail on import. Keep an explicitly provided
        DATABASE_URL untouched.
        """
        if os.environ.get("VERCEL") and self.database_url == "sqlite:///./psl2speech.db":
            self.database_url = "sqlite:////tmp/psl2speech.db"
        return self

    @property
    def is_production(self) -> bool:
        return self.env == "production"

    def validate_runtime(self) -> None:
        """Fail closed when production is configured with development secrets."""
        if not self.is_production:
            return
        problems: list[str] = []
        if "change-me" in self.secret_key:
            problems.append("SECRET_KEY still uses the development default")
        if "change-me" in self.jwt_secret:
            problems.append("JWT_SECRET still uses the development default")
        if self.secret_key == self.jwt_secret:
            problems.append("SECRET_KEY and JWT_SECRET must be different")
        if not self.cookie_secure:
            problems.append("COOKIE_SECURE must be true in production")
        if len(self.secret_key) < 32:
            problems.append("SECRET_KEY must be at least 32 characters")
        if problems:
            raise RuntimeError("Unsafe production configuration: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.validate_runtime()
    return settings
