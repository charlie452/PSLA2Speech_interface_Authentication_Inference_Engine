# PSL2Speech API Reference

Base URL (development): `http://127.0.0.1:8000/api`
Interactive OpenAPI docs: `GET /api/docs` · OpenAPI schema: `GET /api/openapi.json`

All request and response bodies are JSON (`Content-Type: application/json`). Timestamps are ISO-8601
UTC strings. Identifiers are UUID strings.

---

## Authentication and conventions

| Mechanism | How |
| --- | --- |
| Access token | `Authorization: Bearer <access_token>` — JWT, 15-minute lifetime, kept in SPA memory only |
| Refresh cookie | `psl2s_refresh` — `HttpOnly`, `SameSite=Lax`, `Path=/api/auth`; sent automatically to `/api/auth/*` |
| CSRF | Cookie-authenticated POST/DELETE endpoints (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`) require `X-CSRF-Token` equal to the readable `psl2s_csrf` cookie |
| Permissions | Each endpoint lists the RBAC permission it requires. Denials return `403` and write an `rbac.denied` audit entry |
| Rate limits | Excess requests return `429` with `Retry-After` seconds |
| Request tracing | Optional `X-Request-ID` request header is echoed in responses (otherwise generated) |

### Common error responses

| Status | Meaning |
| --- | --- |
| `400` | Malformed request / invalid state transition |
| `401` | Missing, invalid or expired access token; refresh cookie missing/invalid |
| `403` | Authenticated but lacking the required permission or object ownership |
| `404` | Resource not found (or not visible to the caller) |
| `409` | Conflict (duplicate email, active consent already exists, session already running, guardrail) |
| `413` | Request body larger than 2 MiB |
| `422` | Validation failure. `detail` is either FastAPI's list of field errors or an object such as `{"message": "...", "problems": ["..."]}` (password policy) |
| `429` | Rate limit exceeded |
| `503` | Inference engine disabled, unreachable, timed out, missing ML packages for real-time detection, or returned an invalid response (inference and live engine endpoints only) |

### Shared object shapes

**UserPublic**

```json
{
  "id": "uuid",
  "email": "signer@psl2speech.test",
  "full_name": "Maria Signer",
  "role": "signer",
  "is_active": true,
  "is_verified": true,
  "totp_enabled": false,
  "last_login_at": "2026-01-01T10:00:00Z",
  "created_at": "2026-01-01T09:00:00Z"
}
```

**TokenResponse**

```json
{ "access_token": "<jwt>", "token_type": "bearer", "expires_in": 900, "user": { /* UserPublic */ } }
```

---

## 1. System (`meta.py`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | none | `{"status":"ok","service":"...","environment":"development","database":"ok","inference_engine":{"enabled":true,"url":"http://127.0.0.1:8100"},"tts":{"enabled":true,"provider":"edge-tts","voices":{"women":"ur-PK-UzmaNeural","men":"ur-PK-AsadNeural"}}}`. `database` is checked with `SELECT 1` and becomes `"degraded"` only if SQLite is unreachable. Neither the engine nor the speech provider is contacted here. Excluded from the default rate limit |
| GET | `/meta/security` | none | Public policy metadata: password rules, role list, lockout threshold/minutes, token lifetimes, MFA description |
| GET | `/public/vocabulary` | none | Verified translator phrases for the public home, ordered by `sentence_code`. Only `review_status = "verified"` entries are returned, in the reduced `PublicVocabularyOut` shape below. Covered by the default per-IP rate limit |
| POST | `/public/tts` | none | Body: `{text, voice?, rate?}`. Synthesizes Urdu text with a neural Pakistani Urdu voice and returns `audio/mpeg` (MP3). `voice` is `women` (default, `ur-PK-UzmaNeural`) or `men` (`ur-PK-AsadNeural`); `rate` is 0.5–1.5 (default 0.95). Text is trimmed and limited to 500 characters; results are cached in memory. Per-IP `RATE_LIMIT_TTS` bucket (default 60 / 5 min, `429` + `Retry-After`). Provider/network failures return a clean `503` with `{"detail": "..."}` so the browser can fall back to local speech synthesis |

**PublicVocabularyOut** (the public home's phrase catalogue — no drafts, review metadata, author ids or timestamps):

```json
{
  "id": "uuid", "sentence_code": "GREET_01", "glosses": "ASSALAM_O_ALAIKUM",
  "urdu_text": "السلام علیکم", "roman_text": "Assalam-o-Alaikum",
  "english_text": "Assalam-o-Alaikum", "quick_talk_rank": 1, "domain": "greetings"
}
```

`quick_talk_rank` (1–99) marks the phrase as a Quick Talk tile (the frontend shows ranks 1–6 in order);
it is `null` for other phrases.

**`POST /api/public/tts`** returns raw MP3 bytes, not JSON:

```powershell
$audio = Invoke-WebRequest -Method Post -Uri "$api/public/tts" `
  -ContentType "application/json" `
  -Body '{"text":"السلام علیکم","voice":"women","rate":0.92}' -OutFile "urdu.mp3"
```

Responses: `200` `audio/mpeg` (with `Content-Disposition: inline`), `422` invalid/empty text, voice
or rate, `429` rate limited, `503` provider disabled/unavailable/timed out. The endpoint is public
because the translator home is usable without an account; it stores no request data and sends only
the phrase text and voice choice to Microsoft Edge's speech service. Disable server-side synthesis
with `PSL_TTS_ENABLED=false` — the frontend then uses the browser's local voices.

---

## 2. Authentication (`/api/auth`)

| Method | Path | Auth | Rate limit | Description |
| --- | --- | --- | --- | --- |
| POST | `/auth/register` | none | register bucket | Create a **signer** or **listener** account. Body: `{email, full_name, password, role?}`. `201` → UserPublic. `409` duplicate email; `422` policy violations in `detail.problems`. The user row (Argon2id hash) is committed to the persistent SQLite database `backend/psl2speech.db` and survives backend restarts; privileged roles are rejected |
| POST | `/auth/login` | none | login bucket (per IP + per account) | Body: `{email, password}`. Returns `TokenResponse` and sets cookies, **or** `{mfa_required: true, mfa_token, expires_in}` if TOTP is enabled. `401` generic failure; `429` with `Retry-After` when the account is temporarily locked; `403` when the account is disabled |
| POST | `/auth/login/2fa` | none (MFA token in body) | MFA bucket | Body: `{mfa_token, code}` where `code` is a 6-digit TOTP or a recovery code `XXXXX-XXXXX`. Returns `TokenResponse` + cookies |
| POST | `/auth/refresh` | refresh cookie + `X-CSRF-Token` | — | Rotates the refresh token and returns a fresh `TokenResponse` + cookies. Reuse of a revoked token revokes the family and returns `401` |
| POST | `/auth/logout` | access token + CSRF | — | Revokes the presented refresh token and clears cookies |
| POST | `/auth/logout-all` | access token + CSRF | — | Revokes all active refresh tokens for the user and clears cookies |
| GET | `/auth/me` | access token | — | Current UserPublic |
| PATCH | `/auth/me` | access token | — | Body: `{full_name}` (2–120 chars). Returns updated UserPublic; audits `profile.updated` |
| POST | `/auth/change-password` | access token | — | Body: `{current_password, new_password}`. Enforces policy + last-3 history, revokes other sessions, returns a fresh `TokenResponse` |
| GET | `/auth/sessions` | access token | — | List active refresh sessions: `[{id, issued_at, expires_at, ip_address, user_agent, revoked_at}]` |
| DELETE | `/auth/sessions/{session_id}` | access token | — | Revoke one of your own sessions. `404` if not yours/unknown |
| POST | `/auth/2fa/setup` | access token | — | Begin TOTP enrolment. Returns `{secret, otpauth_uri, issuer}`; secret stored encrypted, not yet active |
| POST | `/auth/2fa/enable` | access token | — | Body: `{code}` (6 digits). Activates 2FA and returns `{enabled: true, recovery_codes: ["XXXXX-XXXXX", …]}` shown once |
| POST | `/auth/2fa/disable` | access token | — | Body: `{password, code}` (TOTP or recovery code). Disables 2FA |

Cookie details on login / refresh / MFA success:

- `psl2s_refresh=<opaque>` — `HttpOnly`, `Secure` per config, `SameSite` per config, `Path=/api/auth`, `Max-Age` = refresh lifetime.
- `psl2s_csrf=<random>` — readable by JavaScript, `Path=/`, same lifetime.

---

## 3. Users (`/api/users`, administrator)

All endpoints require `user:manage` (Developer).

| Method | Path | Description |
| --- | --- | --- |
| GET | `/users?q=&role=&limit=50&offset=0` | List accounts (newest first). `q` matches name/email substring; `role` is one of the five roles; `limit` 1–200 |
| PATCH | `/users/{user_id}/role` | Body: `{role}`. Returns updated UserPublic. Guardrails: `409` when demoting the last developer or removing your own developer role |
| PATCH | `/users/{user_id}/status` | Body: `{is_active}`. Returns updated UserPublic. Guardrails: `409` when deactivating yourself or the last active developer |
| GET | `/users/meta/roles` | `[{value, label}]` for the five roles |

Role and status changes are audited (`user.role_changed`, `user.status_changed`).

---

## 4. Audit trail (`/api/audit`)

Requires `audit:read` (Developer). Every call writes an `audit.viewed` entry.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/audit?action=&outcome=&actor_email=&limit=100&offset=0` | Newest first. `action` exact match (≤ 64 chars), `outcome` ∈ `success｜failure｜denied`, `actor_email` exact lowercase match, `limit` 1–500 |

Response item (AuditEntry):

```json
{
  "id": "uuid",
  "created_at": "2026-01-01T10:00:00Z",
  "actor_id": "uuid-or-null",
  "actor_email": "developer@psl2speech.test",
  "action": "auth.login.success",
  "outcome": "success",
  "target_type": "user",
  "target_id": "uuid-or-null",
  "ip_address": "127.0.0.1",
  "detail": "{\"role\": \"developer\"}"
}
```

There is no create/update/delete endpoint; database triggers reject mutation.

---

## 5. Vocabulary (`/api/vocabulary`)

| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/vocabulary?domain=&review_status=` | `vocabulary:read` | Ordered by `sentence_code`. `domain` ∈ `greetings｜directions｜education｜medical｜general`; `review_status` ∈ `pending｜verified｜correction` |
| POST | `/vocabulary` | `vocabulary:write` | Body: `{sentence_code, glosses: [..], urdu_text, domain, roman_text?, english_text?, quick_talk_rank?}`. `sentence_code` matches `^[A-Z0-9_\-]+$` (2–40 chars); `glosses` is a list of 1–40 tokens stored pipe-joined; `roman_text`/`english_text` ≤ 300 chars (whitespace-collapsed, empty → `null`); `quick_talk_rank` 1–99. `201` → VocabularyOut; `409` duplicate code |
| PATCH | `/vocabulary/{entry_id}` | `vocabulary:write` | Body: any of `{glosses, urdu_text, roman_text, english_text, quick_talk_rank, domain}`. Editing resets `review_status` to `pending` |
| POST | `/vocabulary/{entry_id}/verify` | `vocabulary:verify` | Body: `{decision: "verified"｜"correction", note?}`. Sets review status, reviewer and timestamp; audited as `vocabulary.verified` / `vocabulary.correction`. Verified entries become available on `GET /api/public/vocabulary` |

VocabularyOut:

```json
{
  "id": "uuid", "sentence_code": "GREET_01", "glosses": "ASSALAM_O_ALAIKUM",
  "urdu_text": "…", "roman_text": "Assalam-o-Alaikum", "english_text": "Assalam-o-Alaikum",
  "quick_talk_rank": 1, "domain": "greetings", "review_status": "verified",
  "verified_by": "uuid-or-null", "verified_at": "…", "created_at": "…", "updated_at": "…"
}
```

---

## 6. Consent & dataset

| Method | Path | Permission / rule | Description |
| --- | --- | --- | --- |
| GET | `/signers` | collector / expert / developer | List all users with role `signer` (UserPublic) |
| GET | `/consent/{signer_id}` | Owner signer, or collector / expert / developer | Latest consent record for the signer → ConsentOut. `404` if none (the signer UI treats this as "no consent"); `403` for other signers/listeners |
| POST | `/consent` | `consent:write`; a signer may only pass their own `signer_id` | Body: `{signer_id, scope?, video_allowed?}`. Creates a new active consent. `409` if an active consent already exists |
| POST | `/consent/{consent_id}/withdraw` | Signer owner of the record, or collector/developer | Sets `withdrawn_at`; returns ConsentOut. Immediate effect on future captures |
| POST | `/dataset/samples` | `dataset:write` (collector/developer) | Body: `{sentence_id, signer_id, duration_ms (300–60000), landmark_file (3–255 chars), has_video?, quality_status?: accepted｜retake｜rejected}`. **`403`** if no active consent, or if `has_video=true` without `video_allowed` (audited as `dataset.sample.blocked_no_consent`). `201` → SampleOut |
| GET | `/dataset/samples?signer_id=&limit=50` | `dataset:read` | Newest first, `limit` 1–200. SampleOut includes `consent_id`, `captured_at`, `duration_ms`, `landmark_file`, `has_video`, `quality_status`, `sentence_id`, `signer_id` |

ConsentOut:

```json
{
  "id": "uuid", "signer_id": "uuid", "scope": "PSL2Speech dataset recording",
  "video_allowed": false, "granted_at": "…", "withdrawn_at": null, "recorded_by": "uuid"
}
```

Signers cannot call `GET /api/signers`, `GET /api/dataset/samples` or `POST /api/dataset/samples`
(no `consent:read` / `dataset:read` / `dataset:write`).

---

## 7. Live sessions & transcripts (`/api/live-sessions`)

| Method | Path | Permission / rule | Description |
| --- | --- | --- | --- |
| POST | `/live-sessions` | `session:start` (signer, collector, developer) | Body: `{model_version?: "demo-1.0", confidence_threshold?: 0.70 (0–1)}`. `409` if you already have a running session. `201` → LiveSessionOut |
| POST | `/live-sessions/{id}/stop` | Session owner or developer | Marks the session stopped and sets `ended_at`. Idempotent for already-stopped sessions |
| POST | `/live-sessions/{id}/events` | Session owner or developer; session must be running | Body: `{gloss_output?, confidence (0–1), outcome: accepted｜low_confidence｜out_of_vocabulary, urdu_text?, spoken?, timings?: {stage: ms}}`. **`422`** if `outcome != "accepted"` and `spoken=true` (FR-08) — and also if `outcome == "accepted"` with `confidence` below the session threshold. `409` if the session is stopped. `201` → `{id, live_session_id, gloss_output, confidence, outcome, created_at}` |
| POST | `/live-sessions/{id}/recognize` | Session owner or Developer (write), session running | Body: `{candidates: [[{word, prob}], …], spoken?}` — 1–8 positions (signed words), each 1–10 candidates, `word` 1–32 lowercase letters/underscores (whitespace and case are normalised), `prob` 0–1. Calls the KRR engine's `/sentence`, applies the session threshold and stores the event/utterance/timings. `201` → RecognizeResult (below). `409` if stopped; `503` if the engine is offline |
| POST | `/live-sessions/{id}/realtime/frame` | Session owner or Developer (write), session running | Body: `{image}` — base64 JPEG/PNG (data URL prefix allowed, max 1.5 M chars). Forwards the frame to the engine's `/realtime/frame` with the session id as stream id. Returns `{signing, active, detected: [{word, prob}, …]}` where `detected` holds the up to 3 top candidates once a sign finishes (empty while listening/signing). `409` if stopped; `422` if the image is too short; `503` if the engine is offline or lacks the ML packages. Covered by the `RATE_LIMIT_REALTIME` bucket (default 3600 / 5 min per IP) instead of the default limit |
| POST | `/live-sessions/{id}/realtime/reset` | Session owner or Developer (write) | Drops the engine's segmenter state for this session's stream (best-effort; returns `{"status":"ok"}` even if the engine is offline) |
| GET | `/live-sessions?status=&limit=20` | access token | With `session:read_all` (listener, collector, expert, developer): all sessions newest first (`status` ∈ `running｜stopped`, `limit` 1–100). Otherwise only your own sessions |
| GET | `/live-sessions/{id}/transcript` | Owner, or `session:read_all` / `transcript:read_all` | Returns `{session: LiveSessionOut, events: [...]}` ordered by creation time |

LiveSessionOut:

```json
{
  "id": "uuid", "owner_id": "uuid", "model_version": "demo-1.0",
  "confidence_threshold": 0.7, "status": "stopped",
  "started_at": "…", "ended_at": "…"
}
```

Transcript event:

```json
{
  "id": "uuid", "gloss_output": "GREET_01", "confidence": 0.93,
  "outcome": "accepted", "created_at": "…",
  "urdu_text": "…", "spoken": true,
  "timings": { "capture+landmarks": 310, "normalisation+segmentation": 145, "recognition": 236, "translation+tts": 208 }
}
```

`POST /live-sessions/{id}/recognize` — engine-backed recognition (FR-08 enforced server-side):

- The signed word order is the order of `candidates`; each inner list holds the classifier's top-k
  guesses for that position (the Live page sends one candidate `{word, prob: 0.92}` per selected
  word). Candidates must already come from engine vocabulary; unknown word ids are ignored by KRR.
- `top_confidence` is the highest probability in the **first** position.
- Outcome rules:
  - `out_of_vocabulary` — the engine returned no usable word (or could not produce an Urdu
    sentence): `urdu_text`/`english_text` are `null`, no utterance is stored, `spoken` is `false`.
  - `low_confidence` — `top_confidence` is below the session's `confidence_threshold`:
    `urdu_text`/`english_text` are `null`, no utterance is stored, `spoken` is `false` even if the
    request sent `spoken: true`.
  - `accepted` — otherwise: `gloss_output` is the KRR-ordered words pipe-joined in uppercase,
    `english_text`/`urdu_text` hold the sentence, and an utterance with `spoken = request.spoken` is
    stored.
- Each successfully completed call (`201`) records a `RecognitionEvent`, a `StageTiming` named
  `krr+sentence` (milliseconds spent in the engine call) and an audit row
  `recognition.event.created` with `detail: {"outcome", "confidence", "engine": "psl-krr", "frame"}`.
  If the engine is offline the call returns `503` and nothing is written.

RecognizeResult:

```json
{
  "id": "uuid", "live_session_id": "uuid", "gloss_output": "I|SICK|DOCTOR|HELP",
  "confidence": 0.92, "outcome": "accepted", "created_at": "…",
  "english_text": "I am sick and need the doctor's help.",
  "urdu_text": "میں بیمار ہوں اور مجھے ڈاکٹر کی مدد چاہیے۔",
  "spoken": true, "words": ["i", "sick", "doctor", "help"],
  "valid": true, "frame": "report(i,sick,[help],doctor)",
  "reranked": false, "timings": { "krr+sentence": 11.4 }
}
```

- For `low_confidence` and `out_of_vocabulary` outcomes no Urdu utterance is stored:
  `urdu_text` and `english_text` are `null`, no utterance row is created and `spoken` is `false`.
- Timings are a free-form `{stage: ms}` map. The live-session simulation sends four combined stages:
  `capture+landmarks`, `normalisation+segmentation`, `recognition`, `translation+tts`.
- The public translator home uses the same endpoints when a signed-in signer, collector or developer
  selects a demo phrase: it creates (or reuses, on `409`, after checking `GET /live-sessions?status=running`)
  a session with `model_version: "translator-home-demo"` and `confidence_threshold: 0.7`, then posts
  `accepted` events with `confidence: 0.95` and `timings: { "home_selection": <ms> }`. Leaving the home
  stops that session with `POST /live-sessions/{id}/stop`.

---

## 8. Inference engine (`/api/inference`)

All routes require a valid access token (any signed-in role) and are covered by the default
per-IP rate limit. They proxy the local PSL prototype KRR service (`psl_prototype_final`) — the
backend talks HTTP to `PSL_ENGINE_URL` (default `http://127.0.0.1:8100`), sending
`X-API-Key: <PSL_ENGINE_API_KEY>` when configured. The browser never calls the engine directly.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/inference/status` | Non-raising status snapshot: `{available, enabled, url, words: ["i", …], labels: {word: {urdu, domain}}, error}`. When the engine is offline `available` is `false`, `error` explains why, and the HTTP status is still `200` |
| GET | `/inference/vocabulary` | `{words, labels}` from the engine. `503` if the engine is unavailable |
| POST | `/inference/interpret` | Body: `{words: ["i", "sick", …]}` (1–8 words, each ≤ 32 chars; trimmed/lowercased). Returns the engine's KRR interpretation: `{valid, coh, frame, en, ur, unused, words, ignored, warnings}`. `503` when offline |
| POST | `/inference/sentence` | Body: `{candidates: [[{word, prob}, …], …], use_krr?: true}` (1–8 positions, 1–10 candidates per position, `prob` 0–1, lowercase `word` 1–32 chars, normalised). Returns the engine's best sentence: `valid, coh, frame, en, ur, unused, words, score, logp, reranked, ignored, warnings, alternatives`. `503` when offline |

Engine service HTTP API (default `http://127.0.0.1:8100`; set `PSL_API_KEY` on the engine to require
`X-API-Key` on `/sentence`, `/interpret`, `/realtime/frame` and `/realtime/reset`):

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Runs a Prolog self-check; `{"status":"ok"}` or `503` |
| GET | `/vocabulary` | `{words: [{word, urdu, domain}, …]}` — 25 entries from the prototype config |
| GET | `/vocab` | `{words: ["i", …]}` — word ids only (legacy shape) |
| POST | `/sentence` | Body: `{candidates: [[{word, prob}], …], use_krr?: true}` → best sentence object |
| POST | `/interpret` | Body: `{words: [...]}` → interpretation object for a word sequence |
| POST | `/realtime/frame` | Body: `{stream_id, image}` → `{signing, active, detected}`. Keeps one time-based segmenter per `stream_id`; when a sign ends the clip is classified and the top-3 words are returned. Loads MediaPipe/OpenCV/scikit-learn and `models/psl_model.joblib` lazily; `503` with a readable `detail` if the ML packages are missing, `422` for an undecodable image |
| POST | `/realtime/reset` | Body: `{stream_id}` → drops that stream's segmenter state (`{"status":"ok"}`) |

Example `/api/inference/interpret` response (Urdu omitted here for brevity):

```json
{
  "valid": true, "coh": 0.5, "frame": "report(i,sick,[help],doctor)",
  "en": "I am sick and need the doctor's help.", "ur": "…",
  "unused": [], "words": ["i", "sick", "doctor", "help"],
  "ignored": [], "warnings": []
}
```

`valid` means the Prolog knowledge base matched a semantic frame; `frame` is that frame (or a
`fallback(...)` when only a word list could be rendered). The prototype's 25-word vocabulary comes
from `psl_prototype_final/psl_prototype/config.py` (`WORDS`: word id, Urdu label, domain). A `503`
response carries `{"detail": "..."}` with a human-readable reason (disabled, unreachable, timed out
or rejected by the engine) and never includes a stack trace.

---

## 9. Quick cURL / PowerShell walkthrough

```powershell
$api = "http://127.0.0.1:8000/api"

# Public translator vocabulary — no authentication required
Invoke-RestMethod -Uri "$api/public/vocabulary"

# Sign in as the demo developer (stores cookies in a session)
$login = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -SessionVariable s `
  -ContentType "application/json" `
  -Body '{"email":"developer@psl2speech.test","password":"Demo-Str0ng-Pass!2026"}'
$token = $login.access_token
$headers = @{ Authorization = "Bearer $token" }

# List users
Invoke-RestMethod -Uri "$api/users?limit=10" -Headers $headers -WebSession $s

# List all live sessions and read one transcript
$sessions = Invoke-RestMethod -Uri "$api/live-sessions" -Headers $headers -WebSession $s
Invoke-RestMethod -Uri "$api/live-sessions/$($sessions[0].id)/transcript" -Headers $headers -WebSession $s

# Inference engine: status (works even when engine is offline), then build a sentence
$engine = Invoke-RestMethod -Uri "$api/inference/status" -Headers $headers -WebSession $s
$engine.available
$body = @{ words = @("i", "sick", "doctor", "help") } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$api/inference/interpret" -Headers $headers -WebSession $s `
  -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))

# Refresh (requires the CSRF header echoed from the psl2s_csrf cookie)
$csrf = ($s.Cookies.GetCookies("http://127.0.0.1:8000") | Where-Object Name -eq "psl2s_csrf").Value
Invoke-RestMethod -Method Post -Uri "$api/auth/refresh" -WebSession $s -Headers @{ "X-CSRF-Token" = $csrf }
```

(The `Invoke-RestMethod` session keeps the `HttpOnly` refresh cookie; in the real SPA the browser
manages cookies automatically.)
