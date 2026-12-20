from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated

from email_validator import EmailNotValidError, validate_email
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator

from .models import utcnow


def _validate_email(value: str) -> str:
    """RFC-style email validation that also accepts demo domains such as .local/.test."""
    if not isinstance(value, str) or len(value) > 320:
        raise ValueError("Invalid email address")
    try:
        info = validate_email(
            value.strip(),
            check_deliverability=False,
            test_environment=True,
        )
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from exc
    return info.normalized.lower()


Email = Annotated[str, AfterValidator(_validate_email)]

PASSWORD_MIN = 12
PASSWORD_MAX = 128

COMMON_PASSWORDS = {
    "password", "password1", "password123", "123456789012", "qwertyuiop",
    "letmein123", "welcome123", "admin12345", "iloveyou123", "changeme123",
    "psl2speech", "signlanguage", "urdu123456", "pakistan123",
}

SYMBOLS = set("!@#$%^&*()-_=+[]{};:'\",.<>/?\\|`~")


def password_problems(password: str, email: str = "", name: str = "") -> list[str]:
    """Return every policy violation so the UI can explain all of them at once."""
    problems: list[str] = []
    if len(password) < PASSWORD_MIN:
        problems.append(f"Use at least {PASSWORD_MIN} characters.")
    if len(password) > PASSWORD_MAX:
        problems.append(f"Use at most {PASSWORD_MAX} characters.")
    if not re.search(r"[A-Z]", password):
        problems.append("Add an uppercase letter.")
    if not re.search(r"[a-z]", password):
        problems.append("Add a lowercase letter.")
    if not re.search(r"\d", password):
        problems.append("Add a digit.")
    if not any(ch in SYMBOLS for ch in password):
        problems.append("Add a symbol.")
    lowered = password.lower()
    predictable = ("password", "qwerty", "letmein", "welcome", "iloveyou", "changeme", "abc123")
    if lowered in COMMON_PASSWORDS or any(word in lowered for word in predictable):
        problems.append("This password is too common or predictable.")
    if email:
        local = email.split("@")[0].lower()
        if local and len(local) >= 4 and local in lowered:
            problems.append("Do not include your email address in the password.")
    for token in re.split(r"[^a-z]+", name.lower()):
        if len(token) >= 4 and token in lowered:
            problems.append("Do not include your name in the password.")
            break
    if re.search(r"(.)\1{2,}", password):
        problems.append("Avoid repeating the same character three or more times.")
    return problems


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserPublic(ORMModel):
    id: str
    email: Email
    full_name: str
    role: str
    is_active: bool
    is_verified: bool
    totp_enabled: bool
    last_login_at: datetime | None = None
    created_at: datetime


class RegisterRequest(BaseModel):
    email: Email
    full_name: str = Field(min_length=2, max_length=120)
    password: str = Field(min_length=PASSWORD_MIN, max_length=PASSWORD_MAX)
    # Public self-registration may only create unprivileged accounts. Privileged
    # roles are assigned by a developer through the admin API.
    role: str = Field(default="signer", pattern="^(signer|listener)$")

    @field_validator("full_name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not re.fullmatch(r"[A-Za-z\u0600-\u06FF .'\-]+", cleaned):
            raise ValueError("Name contains unsupported characters")
        return cleaned


class LoginRequest(BaseModel):
    email: Email
    password: str = Field(min_length=1, max_length=PASSWORD_MAX)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserPublic


class MfaRequiredResponse(BaseModel):
    mfa_required: bool = True
    mfa_token: str
    expires_in: int


class MfaVerifyRequest(BaseModel):
    mfa_token: str = Field(min_length=10, max_length=4096)
    code: str = Field(min_length=6, max_length=20)


class RefreshResponse(TokenResponse):
    pass


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=PASSWORD_MAX)
    new_password: str = Field(min_length=PASSWORD_MIN, max_length=PASSWORD_MAX)


class ProfileUpdate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)


class RoleUpdate(BaseModel):
    role: str = Field(pattern="^(signer|listener|collector|expert|developer)$")


class StatusUpdate(BaseModel):
    is_active: bool


class TotpSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    issuer: str


class TotpEnableRequest(BaseModel):
    code: str = Field(min_length=6, max_length=6)


class TotpEnableResponse(BaseModel):
    enabled: bool = True
    recovery_codes: list[str]


class TotpDisableRequest(BaseModel):
    password: str = Field(min_length=1, max_length=PASSWORD_MAX)
    code: str = Field(min_length=6, max_length=10)


class SessionInfo(ORMModel):
    id: str
    issued_at: datetime
    expires_at: datetime
    ip_address: str | None
    user_agent: str | None
    revoked_at: datetime | None


class AuditEntry(ORMModel):
    id: str
    created_at: datetime
    actor_id: str | None
    actor_email: str | None
    action: str
    outcome: str
    target_type: str | None
    target_id: str | None
    ip_address: str | None
    detail: str | None


class VocabularyCreate(BaseModel):
    sentence_code: str = Field(min_length=2, max_length=40, pattern=r"^[A-Z0-9_\-]+$")
    glosses: list[str] = Field(min_length=1, max_length=40)
    urdu_text: str = Field(min_length=1, max_length=500)
    roman_text: str | None = Field(default=None, max_length=300)
    english_text: str | None = Field(default=None, max_length=300)
    quick_talk_rank: int | None = Field(default=None, ge=1, le=99)
    domain: str = Field(pattern="^(greetings|directions|education|medical|general)$")

    @field_validator("glosses")
    @classmethod
    def _clean_glosses(cls, value: list[str]) -> list[str]:
        cleaned = [g.strip().upper() for g in value if g.strip()]
        if not cleaned:
            raise ValueError("At least one gloss is required")
        return cleaned

    @field_validator("roman_text", "english_text")
    @classmethod
    def _clean_optional_label(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = " ".join(value.split())
        return cleaned or None


class VocabularyUpdate(BaseModel):
    glosses: list[str] | None = Field(default=None, min_length=1, max_length=40)
    urdu_text: str | None = Field(default=None, min_length=1, max_length=500)
    roman_text: str | None = Field(default=None, max_length=300)
    english_text: str | None = Field(default=None, max_length=300)
    quick_talk_rank: int | None = Field(default=None, ge=1, le=99)
    domain: str | None = Field(default=None, pattern="^(greetings|directions|education|medical|general)$")


class VocabularyOut(ORMModel):
    id: str
    sentence_code: str
    glosses: str
    urdu_text: str
    roman_text: str | None = None
    english_text: str | None = None
    quick_talk_rank: int | None = None
    domain: str
    review_status: str
    verified_by: str | None
    verified_at: datetime | None
    created_at: datetime
    updated_at: datetime


class PublicVocabularyOut(ORMModel):
    """Subset of a verified sentence that the public translator home may show."""

    id: str
    sentence_code: str
    glosses: str
    urdu_text: str
    roman_text: str | None = None
    english_text: str | None = None
    quick_talk_rank: int | None = None
    domain: str


class TtsRequest(BaseModel):
    """Request body for the public neural Urdu speech endpoint."""

    text: str = Field(min_length=1, max_length=500)
    voice: str = Field(default="women", pattern="^(women|men)$")
    rate: float = Field(default=0.95, ge=0.5, le=1.5)

    @field_validator("text")
    @classmethod
    def _clean_tts_text(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("Text is required")
        if any(ord(ch) < 32 for ch in cleaned):
            raise ValueError("Text contains unsupported control characters")
        return cleaned


class VocabularyVerify(BaseModel):
    decision: str = Field(pattern="^(verified|correction)$")
    note: str | None = Field(default=None, max_length=300)


class ConsentCreate(BaseModel):
    signer_id: str = Field(min_length=36, max_length=36)
    scope: str = Field(default="PSL2Speech dataset recording", max_length=255)
    video_allowed: bool = False


class ConsentOut(ORMModel):
    id: str
    signer_id: str
    scope: str
    video_allowed: bool
    granted_at: datetime
    withdrawn_at: datetime | None
    recorded_by: str | None


class SampleCreate(BaseModel):
    sentence_id: str
    signer_id: str
    duration_ms: int = Field(ge=300, le=60_000)
    landmark_file: str = Field(min_length=3, max_length=255)
    has_video: bool = False
    quality_status: str = Field(default="accepted", pattern="^(accepted|retake|rejected)$")


class SampleOut(ORMModel):
    id: str
    sentence_id: str
    signer_id: str
    consent_id: str
    captured_at: datetime
    duration_ms: int
    landmark_file: str
    has_video: bool
    quality_status: str


class LiveSessionCreate(BaseModel):
    model_version: str = Field(default="demo-1.0", max_length=60)
    confidence_threshold: float = Field(default=0.70, ge=0.0, le=1.0)


class RecognitionEventCreate(BaseModel):
    gloss_output: str | None = Field(default=None, max_length=500)
    confidence: float = Field(ge=0.0, le=1.0)
    outcome: str = Field(pattern="^(accepted|low_confidence|out_of_vocabulary)$")
    urdu_text: str | None = Field(default=None, max_length=500)
    spoken: bool = False
    timings: dict[str, float] = Field(default_factory=dict)


class LiveSessionOut(ORMModel):
    id: str
    owner_id: str
    model_version: str
    confidence_threshold: float
    status: str
    started_at: datetime
    ended_at: datetime | None


class RecognitionEventOut(ORMModel):
    id: str
    live_session_id: str
    gloss_output: str | None
    confidence: float
    outcome: str
    created_at: datetime


class EngineCandidate(BaseModel):
    word: str = Field(min_length=1, max_length=32, pattern=r"^[a-z_]+$")
    prob: float = Field(ge=0.0, le=1.0)

    @field_validator("word", mode="before")
    @classmethod
    def _normalise_word(cls, value: object) -> str:
        return str(value).strip().lower()


class EngineInterpretRequest(BaseModel):
    words: list[str] = Field(min_length=1, max_length=8)

    @field_validator("words")
    @classmethod
    def _clean_words(cls, value: list[str]) -> list[str]:
        cleaned = [str(word).strip().lower() for word in value if str(word).strip()]
        if not cleaned:
            raise ValueError("Provide at least one word")
        if any(len(word) > 32 for word in cleaned):
            raise ValueError("Each word id must be at most 32 characters")
        return cleaned[:8]


class EngineSentenceRequest(BaseModel):
    candidates: list[list[EngineCandidate]] = Field(min_length=1, max_length=8)
    use_krr: bool = True

    @field_validator("candidates")
    @classmethod
    def _limit_positions(cls, value: list[list[EngineCandidate]]) -> list[list[EngineCandidate]]:
        for position in value:
            if not position:
                raise ValueError("Each candidate position needs at least one word")
            if len(position) > 10:
                raise ValueError("Each candidate position accepts at most 10 words")
        return value


class RecognitionEngineRequest(BaseModel):
    candidates: list[list[EngineCandidate]] = Field(min_length=1, max_length=8)
    spoken: bool = False

    @field_validator("candidates")
    @classmethod
    def _limit_positions(cls, value: list[list[EngineCandidate]]) -> list[list[EngineCandidate]]:
        for position in value:
            if not position:
                raise ValueError("Each candidate position needs at least one word")
            if len(position) > 10:
                raise ValueError("Each candidate position accepts at most 10 words")
        return value


class RecognitionFrameRequest(BaseModel):
    image: str = Field(min_length=16, max_length=1_500_000)


class RecognitionFrameOut(BaseModel):
    signing: bool = False
    active: bool = False
    detected: list[EngineCandidate] = Field(default_factory=list)


class RecognitionEngineOut(RecognitionEventOut):
    english_text: str | None = None
    urdu_text: str | None = None
    spoken: bool = False
    words: list[str] = Field(default_factory=list)
    valid: bool = False
    frame: str | None = None
    reranked: bool = False
    timings: dict[str, float] = Field(default_factory=dict)


class Message(BaseModel):
    message: str
    timestamp: datetime = Field(default_factory=utcnow)
