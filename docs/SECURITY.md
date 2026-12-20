# PSL2Speech — Security Design Document

This document describes the security architecture of the PSL2Speech web application for the
Information Security semester project: protected assets, trust boundaries, threat model, controls,
how each control maps to the SRS security requirements, and known limitations.

---

## 1. Scope and protected assets

PSL2Speech processes biometric-adjacent data (hand-landmark sequences, optional sign-language video
clips) from Deaf and hard-of-hearing signers, plus authentication material for five actor roles.

| Asset | Why it matters | Primary controls |
| --- | --- | --- |
| User credentials (passwords) | Account takeover | Argon2id hashes, password policy, history, lockout, rate limits |
| Session tokens (access, refresh, MFA, recovery) | Session hijacking / fixation | Short TTL access JWT in memory, hashed rotating refresh cookie with reuse detection, CSRF double-submit |
| TOTP shared secrets and recovery codes | Second-factor bypass | Fernet encryption at rest, hashed recovery codes, replay protection |
| Signer consent records | Legal/ethical precondition for data capture | Consent gate on every capture, audit events, signer self-service |
| Dataset samples (landmarks, optional video) | Sensitive personal data, re-identification risk | RBAC, consent + video-consent enforcement, no public access |
| Recognition transcripts | Conversation content | Owner-or-read-all RBAC, `no-store` caching |
| Audit trail | Non-repudiation, incident response | Append-only database triggers, restricted read, self-auditing access |
| Application secrets (JWT signing key, encryption key) | Full compromise if leaked | Environment-only config, production fail-closed checks |

**Out of scope / simulated:** model training, video streaming infrastructure, email delivery, and
external identity providers. Real-time camera classification (MediaPipe landmarks + the trained
Extra-Trees model) and the **KRR sentence engine** are integrated over loopback HTTP (see §6.9)
when the engine's own virtualenv is installed, but neither is part of the internet-facing trust
boundary.

---

## 2. Architecture and trust boundaries

```
┌──────────────────────────── Browser (untrusted) ────────────────────────────┐
│  React SPA                                                                   │
│  • access token held in JS memory only (never localStorage/sessionStorage)  │
│  • psl2s_csrf cookie (readable) → X-CSRF-Token header on refresh/logout     │
│  • psl2s_refresh cookie (HttpOnly, path=/api/auth) — JS cannot read it      │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ HTTPS (TLS in production) ; dev: Vite proxy same-origin /api
┌───────────────────────────────▼─────────────────────────────────────────────┐
│  FastAPI backend (trusted)                                                   │
│  Middleware: Security headers → Body limit (2 MiB) → Rate limit →           │
│              TrustedHost → CORS                                              │
│  Auth dependency: verify JWT (iss/aud/exp/jti/pwd stamp) → load user →      │
│                   active check → role from DB → permission check → audit    │
│  Routers: auth · users · audit · vocabulary · dataset · live · inference ·  │
│           meta · public (verified translator phrases only, read-only)        │
└───────────────┬──────────────────────────────────────────┬──────────────────┘
                │ SQLAlchemy                              │ HTTP (loopback only)
┌───────────────▼──────────────────────────┐  ┌────────────▼──────────────────┐
│  SQLite database (trusted)               │  │  PSL KRR engine (semi-trusted)│
│  users · password_history · refresh_     │  │  127.0.0.1:8100               │
│  tokens · recovery_codes · audit_logs    │  │  Prolog knowledge base:       │
│  vocabulary_entries · consent_records ·  │  │  re-rank top-k words, build   │
│  dataset_samples · live_sessions ·       │  │  English + Urdu sentences     │
│  recognition_events · utterances ·       │  │  optional X-API-Key           │
│  stage_timings                           │  │  (PSL_API_KEY /              │
│  Triggers: audit_logs UPDATE/DELETE →    │  │   PSL_ENGINE_API_KEY)         │
│  ABORT                                   │  └───────────────────────────────┘
└──────────────────────────────────────────┘
```

Trust assumptions:

- The server and its database file are trusted; the browser and network are not.
- The SPA is public code; nothing secret is embedded in it. Client-side permission checks are UX
  only — every request is authorised again on the server.
- In production, TLS terminates at a trusted reverse proxy; `COOKIE_SECURE=true`.
- The KRR engine is a local helper bound to loopback (`127.0.0.1:8100`). It is trusted to answer
  computations but its responses are still bounded and escaped: text is rendered only as React text
  nodes, stored sentences are truncated (≤ 500 chars, ≤ 8 words), and failures degrade to `503` /
  “Offline” rather than affecting authentication or database integrity. Its URL comes only from
  server configuration (`PSL_ENGINE_URL`), never from request data.

---

## 3. Threat model (STRIDE)

| # | Threat | STRIDE | Example | Mitigation |
| --- | --- | --- | --- | --- |
| T1 | Credential brute force / stuffing | Spoofing | Automated password guessing | Per-IP and per-account rate limits on login/MFA, 5-failure lockout for 15 min, generic errors, dummy-hash timing equalisation |
| T2 | Credential database theft | Information disclosure | SQLite file exfiltrated | Argon2id (m=64 MiB, t=3, p=4, 32-byte hash) — slow offline cracking; no plaintext secrets |
| T3 | Stolen access token replay | Spoofing | Token leaked from logs/XSS | 15-min TTL, `pwd` stamp invalidation on password change, token only in memory, strict CSP limits XSS |
| T4 | Refresh token theft / replay | Spoofing / Tampering | Cookie copied from disk | HttpOnly + SameSite cookie, hashed at rest, rotation on every refresh, **reuse detection revokes the whole family** |
| T5 | Cross-site request forgery | Tampering | Malicious site triggers refresh/logout | SameSite=Lax cookies plus double-submit CSRF cookie/header check on refresh, logout, logout-all |
| T6 | Session fixation | Spoofing | Attacker pre-sets a session identifier | Server generates opaque 48-byte refresh tokens; cookies are overwritten on login |
| T7 | Privilege escalation via self-registration | Elevation of privilege | Registering as `developer` | Public registration schema allows only `signer` / `listener`; roles changed only by `user:manage` |
| T8 | Horizontal access to other users' data | Information disclosure | Listener opening another signer's transcript or sample list | Object-level checks: sessions/transcripts owner-only unless `*_read_all`; dataset/consent routes require specific permissions |
| T9 | Vertical access via direct API call | Elevation of privilege | Listener calling `/api/users` | `require_permission` dependency on every route; denies are audited as `rbac.denied` |
| T10 | Last-admin lockout / self-sabotage | Denial of service | Demoting or deactivating the only developer; deactivating self | Server guardrails: last developer cannot be demoted/deactivated; self-deactivation/self-demotion blocked |
| T11 | 2FA bypass / interception | Spoofing | Phishing a TOTP code, replaying an old code | Short-lived single-purpose MFA JWT (5 min), TOTP verified within ±1 step, replay rejected by step tracking, code single-use |
| T12 | Recovery-code abuse | Spoofing | Guessing or replaying recovery codes | 8 codes, 50-bit random, stored hashed, marked used on redemption, audited |
| T13 | Malicious dataset injection | Tampering | Capturing samples without consent or with video when not permitted | Server re-checks active consent and `video_allowed` on every `POST /api/dataset/samples`; 403 + `dataset.sample.blocked_no_consent` audit |
| T14 | Audit log tampering | Repudiation | Deleting evidence of an attack | SQLite triggers reject UPDATE and DELETE on `audit_logs`; API exposes no write endpoints; reads audited |
| T15 | User enumeration | Information disclosure | Distinguishing existing emails via login/register responses | Uniform login failure message, dummy password verification for unknown accounts, generic registration conflict wording |
| T16 | XSS / clickjacking / MIME sniffing | Tampering / Info disclosure | Injected script steals in-memory token; UI redressed | CSP `default-src 'self'`, no `innerHTML` with user data (React escapes), `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff` |
| T17 | Oversized body / slow resource exhaustion | Denial of service | Huge JSON payloads | 2 MiB content-length cap (413), Pydantic field limits, default per-IP rate limit |
| T18 | Host header / DNS rebinding | Spoofing | Requests with attacker-controlled Host | `TrustedHostMiddleware` allowlist; CORS restricted to configured origins |
| T19 | Open redirect / sensitive caching | Info disclosure | Proxy caches auth responses | No redirect endpoints; `Cache-Control: no-store` on all `/api` responses; `Referrer-Policy: no-referrer` |
| T20 | Password reuse after change | Spoofing | Reusing an old password | Password history (last 3 hashes) checked on change; all other sessions revoked and old access tokens invalidated by `pwd` stamp |
| T21 | Draft or internal vocabulary leaking to anonymous visitors | Information disclosure | Scraping unverified phrases, authors or review notes from the public translator | Public `GET /api/public/vocabulary` returns only `review_status = "verified"` rows and a reduced field set (`PublicVocabularyOut`: id, code, glosses, Urdu/roman/English text, quick-talk rank, domain) — no drafts, authors, reviewer ids or timestamps; covered by the default per-IP rate limit; all other data stays behind authentication |
| T22 | Unwanted capture of the visitor's camera or files from the public home | Information disclosure / Tampering | A public page silently recording or uploading the visitor's camera/video | The home never opens the camera and never uploads files: the camera panel shows a bundled still, and **Upload Video** accepts a local `video/*` file (≤ 200 MB) previewed only through a browser object URL, revoked when replaced/cleared. CSP restricts media/images to `'self'`, `data:` and `blob:` |
| T23 | Demo recordings being attributed to the wrong user or left running | Repudiation | Home demo session events written under another account or forgotten | Recording only happens for the signed-in caller (`session:start` permission, enforced server-side); the SPA posts with the in-memory bearer token only; the session is owned by that user, stops on unmount/`pagehide`/sign-out, and is labelled `model_version: "translator-home-demo"` in the audit/live-session trail |
| T24 | Inference service abused, spoofed or used to inject content | Spoofing / Tampering / DoS | Another local process masquerades as the engine, returns hostile text or hangs; browser calls the engine directly | Engine bound to loopback only and reached server-side via configured URL (no SSRF from request data); `/api/inference/*` and `/recognize` require a valid access token and carry the global rate limit + 2 MiB body cap; request shapes limited to 8 positions × 10 candidates; HTTP timeouts (`PSL_ENGINE_TIMEOUT`) map to `503`; optional shared `X-API-Key`; outputs length-bounded and rendered as escaped text, never stored as HTML or executed |
| T25 | Access token surviving a password change made in the same second | Spoofing | Login and password change within one wall-clock second keeps the old `pwd` claim valid | `pwd` uses exact epoch microseconds (`security/tokens.py:password_stamp`); regression test `test_password_stamp_has_sub_second_resolution` |

---

## 4. Authentication design

### 4.1 Password storage and policy

- **Hashing:** Argon2id via `argon2-cffi`, parameters `time_cost=3`, `memory_cost=65536` KiB,
  `parallelism=4`, `hash_len=32`, `salt_len=16` (random salt per password). `needs_rehash` enables
  transparent upgrades if parameters change.
- **Policy** (`schemas.password_problems`, mirrored in `PasswordChecklist.jsx`): 12–128 characters,
  at least one uppercase, lowercase, digit and symbol; rejected if it contains common/predictable
  words, the user's email local part, a name token, or the same character three times in a row.
  The server returns **all** violations at once.
- **History:** the last 3 password hashes are retained in `password_history`; reuse is rejected.

### 4.2 Sign-in flow and tokens

1. `POST /api/auth/login` verifies email + password (or burns a dummy hash if the account does not
   exist). Rate limits: per-IP and per-account.
2. Failed attempts increment `failed_login_attempts`; at `LOCKOUT_THRESHOLD` (5) the account is
   locked for `LOCKOUT_MINUTES` (15) and `auth.login.locked` is audited. Inactive accounts are
   refused (`auth.login.disabled`).
3. If TOTP is enabled, the response is `{mfa_required: true, mfa_token}` (not a session). The MFA
   token is a 5-minute JWT with `type: "mfa"` that cannot be used as an access token.
4. `POST /api/auth/login/2fa` accepts either a 6-digit TOTP code or a recovery code
   (`auth.mfa.success` / `auth.mfa.recovery_used`); failures are rate-limited and audited.
5. On success the server issues:
   - **Access token** — JWT (HS256) valid 15 minutes with claims `sub`, `role`, `type:"access"`,
     `jti`, `iat`, `nbf`, `exp`, `iss`, `aud`, and `pwd` (password-changed epoch **microseconds**, so
     a change made in the same wall-clock second still invalidates older tokens). Sent as
     `Authorization: Bearer …` and kept only in frontend memory.
   - **Refresh token** — opaque `secrets.token_urlsafe(48)`, stored as SHA-256 hash with
     `family_id`, `issued_at`, `expires_at` (7 days), `ip_address`, `user_agent`, `revoked_at`.
     Delivered in cookie `psl2s_refresh` (`HttpOnly`, `SameSite=Lax`, `Secure` per config,
     `Path=/api/auth`).
   - **CSRF token** — random value in cookie `psl2s_csrf` (`Path=/`, readable by JS) and required
     in the `X-CSRF-Token` header on cookie-authenticated endpoints.

### 4.3 Refresh rotation and reuse detection

`POST /api/auth/refresh` requires a valid CSRF double-submit pair and the refresh cookie:

- Unknown token → `auth.refresh.unknown`, 401, cookies cleared.
- Already-revoked token presented again → **theft assumed**: every active token in the same
  `family_id` is revoked, `auth.refresh.reuse_detected` is audited, 401 and cookies cleared.
- Valid token → marked revoked, a new token is issued in the same family (`auth.refresh.rotated`),
  and a fresh access token is returned.

### 4.4 Password change, logout, session management

- `POST /api/auth/change-password` verifies the current password, enforces policy and history, then
  revokes all refresh tokens, re-issues a fresh session for the caller, and updates
  `password_changed_at` (stored with microseconds). Existing access tokens fail the `pwd` stamp check
  on the next request, even when issued less than a second before the change. Tokens minted before
  the microsecond-stamp upgrade (seconds) are rejected safely and require a normal sign-in.
- `POST /api/auth/logout` revokes the present refresh token family entry and clears cookies
  (CSRF-protected).
- `POST /api/auth/logout-all` revokes every active token for the user.
- `GET /api/auth/sessions` lists active refresh sessions (ID, user agent, IP, issued/expiry);
  `DELETE /api/auth/sessions/{id}` revokes one session owned by the caller.

### 4.5 Two-factor authentication (TOTP)

- Enrolment: `POST /api/auth/2fa/setup` generates a 160-bit base32 secret, stores it **encrypted**
  with Fernet (key derived from `TOTP_ENCRYPTION_KEY`, or `SECRET_KEY` if unset), and returns the
  `otpauth://` URI + secret for QR/manual entry. Enabling requires a valid code
  (`POST /api/auth/2fa/enable`), which returns 8 single-use recovery codes shown once.
- Verification: RFC 6238 TOTP, SHA-1, 6 digits, 30-second period, ±1 step window; the accepted step
  is stored per user and any code from a step `<= last_used_step` is rejected (replay protection).
  Comparison uses `hmac.compare_digest`.
- Recovery codes: format `XXXXX-XXXXX` from a 32-character unambiguous alphabet (50 bits), stored
  hashed with SHA-256; redeemed codes are marked used.
- Disabling requires both the account password and a valid current TOTP code.
- Recovery-code and code failures increment attempt counters and are audited.

---

## 5. Authorisation model (RBAC)

Five roles model the SRS actors; permissions are fine-grained and checked server-side through
`require_permission(...)`.

| Permission | Signer | Listener | Collector | Expert | Developer |
| --- | :-: | :-: | :-: | :-: | :-: |
| `profile:read`, `profile:update` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `session:start`, `session:stop` | ✓ | | ✓ | | ✓ |
| `session:read_own`, `transcript:read_own` | ✓ | | | | ✓ (via read_all) |
| `session:read_all`, `transcript:read_all` | | ✓ | ✓ | ✓ | ✓ |
| `vocabulary:read` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `vocabulary:write` | | | ✓ | ✓ | ✓ |
| `vocabulary:verify` | | | | ✓ | ✓ |
| `consent:read` | | | ✓ | ✓ | ✓ |
| `consent:write` | ✓ (own only) | | ✓ | | ✓ |
| `dataset:read` | | | ✓ | ✓ | ✓ |
| `dataset:write` | | | ✓ | | ✓ |
| `audit:read` | | | | | ✓ |
| `user:manage` | | | | | ✓ |
| `model:read` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `model:train`, `model:evaluate`, `settings:manage` | | | | | ✓ |

Object-level rules supplement permissions:

- **Sessions / transcripts:** `session:read_all` / `transcript:read_all` allow reading any session;
  without it a user may only read sessions they own (`signer_id == user.id`). Stopping a session or
  posting recognition events requires ownership (or developer role).
- **Consent:** a signer may record/withdraw consent only for their own `signer_id`; collectors and
  developers may act for any signer (`_can_act_for_signers`). Signers can fetch only their own
  consent record.
- **Dataset samples:** creation requires `dataset:write` **and** an active (non-withdrawn) consent
  record for that signer, plus `video_allowed` when `has_video=true`. Signers cannot list the
  dataset (`GET /api/dataset/samples` requires `dataset:read`).
- **Users API:** cannot demote or deactivate the last developer; cannot deactivate or demote self.

Role changes take effect immediately because `get_current_user` reloads the role from the database
rather than trusting the JWT `role` claim.

**Client mirror:** `frontend/src/lib/permissions.js` mirrors this matrix for navigation and route
guards. It is not a security boundary.

---

## 6. Other controls

### 6.1 Rate limiting and lockout

- In-memory sliding-window limiter (`security/rate_limit.py`):
  login per IP + per account, MFA verification, registration, and a broad default per-IP bucket on
  `/api/*` (health excluded). Exceeded limits return `429` with `Retry-After`.
- Account lockout is persisted on the user row (survives restarts); the response message does not
  reveal whether the account exists.

### 6.2 Input validation and abuse limits

- Every request body and query parameter is typed with Pydantic models and constrained lengths,
  regex patterns and numeric ranges (e.g. landmark path ≤ 255 chars, clip duration 300–60 000 ms,
  email validated with `email-validator`).
- Request bodies larger than **2 MiB** are rejected with `413`.
- SQL access goes exclusively through SQLAlchemy parameter binding (no string-built SQL).
- React escapes all rendered values; the app does not use `dangerouslySetInnerHTML`.

### 6.3 Security headers

Applied to every response by `SecurityHeadersMiddleware`:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=(), payment=()` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (HTTPS or `COOKIE_SECURE=true`) |
| `Cache-Control` | `no-store` on `/api/*` |
| `X-Request-ID` | Echoed from request or generated UUID, exposed to CORS clients |

### 6.4 Cookie and CORS policy

- `psl2s_refresh`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/api/auth` (not sent
  to any non-auth endpoint).
- `psl2s_csrf`: readable by JS by design, `SameSite=Lax`, `Path=/`.
- CORS allows only configured origins, only the methods `GET/POST/PATCH/DELETE/OPTIONS`, and only
  `Authorization`, `Content-Type`, `X-CSRF-Token`, `X-Request-ID` headers, with credentials.

### 6.5 Audit logging

`security/audit.py` writes one row per event: timestamp (UTC), actor user ID and **email snapshot**,
action, outcome (`success` / `failure` / `denied`), target type/ID, source IP, user agent, optional
request path/method and JSON detail.

- Append-only enforced with SQL triggers:

  ```sql
  CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
  BEFORE UPDATE ON audit_logs
  BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
  -- similarly audit_logs_no_delete
  ```

- No API route updates or deletes audit rows. Reading requires `audit:read` and itself writes
  `audit.viewed`.
- Event catalogue:

  | Domain | Actions |
  | --- | --- |
  | Registration | `auth.register.success`, `auth.register.duplicate` |
  | Login | `auth.login.success`, `auth.login.failure`, `auth.login.locked`, `auth.login.disabled` |
  | 2FA | `auth.mfa.challenge`, `auth.mfa.success`, `auth.mfa.failure`, `auth.mfa.enabled`, `auth.mfa.disabled`, `auth.mfa.recovery_used` |
  | Sessions | `auth.refresh.rotated`, `auth.refresh.unknown`, `auth.refresh.reuse_detected`, `auth.session.reissued`, `auth.session.revoked`, `auth.logout`, `auth.logout_all` |
  | Account | `profile.updated`, `password.changed`, `password.change.failure` |
  | Access control | `rbac.denied` |
  | Administration | `user.role_changed`, `user.status_changed`, `audit.viewed` |
  | Vocabulary | `vocabulary.created`, `vocabulary.updated`, `vocabulary.verified`, `vocabulary.correction` |
  | Consent & dataset | `consent.recorded`, `consent.withdrawn`, `dataset.sample.created`, `dataset.sample.blocked_no_consent` |
  | Live recognition | `session.started`, `session.stopped`, `recognition.event.created` |

### 6.6 Production configuration guard

`Settings.validate_runtime()` runs at import and startup. With `ENV=production` the process refuses
to start if `SECRET_KEY` or `JWT_SECRET` still contain the development placeholder, are shorter
than 32 characters, or are equal, or if `COOKIE_SECURE` is false.

### 6.7 Frontend token hygiene

- Access token stored in a module-scoped variable (`lib/api.js`) — never `localStorage` or
  `sessionStorage`, so it disappears on reload and is not readable by other tabs or persistent XSS.
- Session restore is a single CSRF-protected `POST /api/auth/refresh` at boot.
- The API wrapper performs one transparent refresh-and-retry on `401` and then raises
  `onSessionExpired` to clear the user and redirect to `/login`.
- The camera preview uses `getUserMedia`. While a session is running, the Live page sends compact
  JPEG frames (480 px wide, quality 0.6) only to the same-origin backend, which forwards them to the
  loopback PSL engine for landmark extraction and classification; frames are not stored in the
  database, logged or sent to third parties, and the stream is stopped when the session ends, the
  camera is turned off or the page unmounts.
- The public translator home (`/`) is the only unauthenticated data surface besides `/api/health`,
  `/api/meta/security`, `/api/auth/*`, `/api/public/vocabulary` and `/api/public/tts`. It displays a
  bundled still
  (`public/psl-demo.png`) plus, if the visitor picks one, a local `video/*` file (≤ 200 MB)
  previewed via `URL.createObjectURL` and never uploaded. The only network calls it makes are the
  public vocabulary read and — for signed-in signers, collectors and developers only — the normal
  authenticated live-session calls used to save demo phrases. Clipboard writes use the Clipboard
  API, and speech is produced by the backend with Microsoft Edge neural Urdu voices
  (`POST /api/public/tts`) when online, with local `speechSynthesis` as the offline fallback. The TTS
  request carries only the phrase text and voice choice — no account, cookie, IP-logging or other
  identifier is stored — but that text is sent to Microsoft's speech service. Disable with
  `PSL_TTS_ENABLED=false` if a deployment must keep all text on-device.

### 6.8 Public translator content and demo recording

| Concern | Control |
| --- | --- |
| Which phrases are public | `GET /api/public/vocabulary` filters `review_status == "verified"`; unverified drafts stay behind `vocabulary:read`. The response model `PublicVocabularyOut` omits reviewer ids, timestamps, review notes and all author information |
| Abuse of the anonymous endpoints | Vocabulary is inside the `/api/*` default per-IP sliding-window rate limit; TTS has its own tighter `RATE_LIMIT_TTS` bucket (default 60 / 5 min, 429 + `Retry-After`), accepts at most 500 characters, and caches identical text/voice/rate requests. Both are cookie-free and `Cache-Control: no-store` is inherited from middleware |
| Offline / API unavailable | The home falls back to a small built-in phrase list in the bundle (no secrets, public demo phrases only) and shows an offline notice; no privileged data is embedded |
| XSS through phrase content | Urdu/English strings are rendered as React text nodes (auto-escaped); the only raw HTML is the static SVG artwork module (`src/home/artwork.js`), which contains no user data |
| Demo recording authorisation | Only clients whose access token carries `session:start` (Signer, Collector, Developer) record phrases. The backend still enforces session ownership and RBAC on `POST /live-sessions` and `/events`; listener/expert browsers never call them and see a read-only footer note |
| Data recorded by the demo | One accepted recognition event per chosen phrase (`gloss_output` = the phrase glosses, confidence 0.95, `outcome: "accepted"`, `spoken: false` unless the visitor pressed Play, `timings: { home_selection: ms }`) under a `translator-home-demo` session owned by the signed-in user. It is not written to the dataset, contains no video/landmarks, and is visible to the same roles as any other live session/audit entry |
| Session cleanup | The session starts on the first recorded phrase, is reused if a `running` `translator-home-demo` session already exists for the caller (handling `409`), and stops on unmount, `pagehide` (`fetch` with `keepalive`) or sign-out. Orphaned running sessions are listed in **Live session → Session history** so they can be stopped manually |

### 6.9 Inference engine integration (PSL prototype KRR service)

The prototype in `..\psl_prototype_final\psl_prototype` runs as a separate local FastAPI service
(`api/server.py`, started by `run_engine.ps1` / `run_engine.cmd` on `127.0.0.1:8100`). The backend
calls it from `app/services/psl_engine.py` using Python's `urllib` over HTTP; it does not import
Torch, MediaPipe or OpenCV, and the browser never talks to the engine.

| Concern | Control |
| --- | --- |
| Exposure | The engine binds to loopback, and the SPA CSP (`connect-src 'self'`) prevents browsers from calling `:8100` directly — the Live page uses `/api/inference/*` and `/api/live-sessions/{id}/recognize` instead. `PSL_ENGINE_URL` is server configuration only, never derived from request input, so the adapter cannot be turned into an SSRF primitive |
| Engine authentication | `PSL_ENGINE_API_KEY` (if set) is sent as `X-API-Key`; setting `PSL_API_KEY` on the engine makes `/interpret`, `/sentence`, `/realtime/frame` and `/realtime/reset` reject missing/incorrect keys (constant-time `hmac.compare_digest`). `/health`, `/vocab` and `/vocabulary` stay open because they expose only the public 25-word label list and health, and the port should remain loopback/internal |
| Caller authentication | Every `/api/inference/*` route depends on `get_current_user` (401 otherwise) and the default per-IP rate limit; `/recognize` and `/realtime/frame` additionally require ownership of a **running** session (owner or Developer, via `_owned_session(write=True)`), returning 404/403/409 appropriately. `/realtime/frame` uses its own per-IP `RATE_LIMIT_REALTIME` bucket (default 3600 / 5 min) because streaming is high-frequency |
| Input limits | `/interpret`: 1–8 words (≤ 32 chars each, trimmed/lowercased). `/sentence` and `/recognize`: 1–8 candidate positions, 1–10 candidates each, `word` matches `^[a-z_]+$` after trimming/lowercasing (≤ 32 chars), `prob` 0–1. `/realtime/frame`: `image` is base64 (data URL allowed) ≤ 1.5 M chars; the engine decodes JPEG/PNG up to 4 M px and downscales the longest side to 960 px. Bodies > 2 MiB are rejected globally. Unknown words are ignored by KRR rather than passed to Prolog as code |
| Outbound request | Timeout `PSL_ENGINE_TIMEOUT` (10 s) plus shorter status probes; realtime frames use at least 30 s because the first frame loads MediaPipe and the model. `urllib` raises cleanly; connection errors, HTTP errors, timeouts, invalid URLs, non-JSON or non-object responses all become `EngineError` → status snapshot `available: false` or HTTP `503` with a short `detail`, never a stack trace |
| Output bounds | Returned words are trimmed to 8 × 32 chars, the stored/returned Urdu and English sentences to 500 chars and the frame to 120 chars. Text is rendered through React text nodes (escaped, no `dangerouslySetInnerHTML`); engine output is never executed, treated as HTML or used in SQL |
| FR-08 at `/recognize` | `top_confidence` is the highest probability in the first position. `accepted` requires both `top_confidence >= session.confidence_threshold` **and** a non-empty Urdu sentence from the engine. Otherwise the outcome is `low_confidence` or `out_of_vocabulary`: no `Utterance` row, `urdu_text`/`english_text` are `null`, `spoken` is always `false` even if requested as `true`, and the frontend does not speak. Each successfully completed call stores the event, a `krr+sentence` timing and an `audit_logs` entry (`recognition.event.created`, detail includes `engine: "psl-krr"` and the frame); an engine outage returns `503` before anything is written |
| Availability / DoS isolation | An offline or disabled engine (`PSL_ENGINE_ENABLED=false`) returns `available: false` from `/status` (still HTTP 200) and `503` from the active endpoints; the rest of the site (auth, transcripts, simulation, vocabulary, admin) keeps working. Engine calls run in a worker thread bounded by the timeout |
| Prototype data | The engine's 25-word vocabulary, reference clips and trained classifier (`models/psl_model.joblib`, covering 21 camera-recognisable words) contain no user data. Camera frames exist only in memory for the duration of a request; training data, recorded dataset samples and transcripts stay in `backend/psl2speech.db` and are never sent to the engine. Real-time classification needs the engine's ML packages (`setup.bat` creates `venv` with MediaPipe/OpenCV/scikit-learn); without them the KRR sentence builder still works and realtime endpoints return a readable `503` |

### 6.10 Account persistence and public registration

- `POST /api/auth/register` accepts only `signer` or `listener` (`UserRegister` pattern); a request
  naming another role is rejected with `422` before any row is written (T7). Email uniqueness is
  enforced by the database and checked before hashing to avoid duplicate accounts.
- Passwords are stored only as Argon2id hashes; the plaintext is never logged, audited or returned.
- The user row and the `auth.register.success` audit row are committed in one transaction to the
  persistent SQLAlchemy database `backend/psl2speech.db`; registration returns a session so the new
  account lands signed in, and the same credentials work after a backend restart.
- Startup seeding runs only when the `users` table is empty; restarting never wipes or re-seeds over
  existing accounts. Schema changes use additive lightweight migrations (`ALTER TABLE … ADD COLUMN`)
  rather than deleting data.
- Deleting `backend\psl2speech.db` resets the deployment but also destroys every registered account,
  session, consent and dataset sample — documented as an explicit destructive action in the README.
- Tests use a separate database file (`backend/tests/test_psl2s.db`, recreated by the test fixtures)
  so running pytest never touches real users.

---

## 7. SRS security requirement traceability

| SRS theme (NFR) | Implementation evidence |
| --- | --- |
| Authentication & password protection | `security/passwords.py`, `schemas.password_problems`, `routers/auth.py`, `tests/test_auth.py` |
| Role-based access control for 5 actors | `security/rbac.py`, `security/deps.py:require_permission`, all routers, `tests/test_rbac.py` |
| Brute-force protection | `security/rate_limit.py`, lockout in `routers/auth.py`, `tests/test_lockout.py` |
| Two-factor authentication | `security/totp.py`, `routers/auth.py`, `pages/SecurityPage.jsx`, `tests/test_2fa.py` |
| Secure session handling | `security/tokens.py`, `security/cookies.py`, refresh rotation/reuse detection, `tests/test_auth.py`, `tests/test_security.py` |
| Consent before recording (FR-18) | `routers/dataset.py:create_sample`, `pages/DatasetPage.jsx`, `tests/test_consent_dataset.py` |
| Low-confidence output not spoken (FR-08) | `routers/live.py` (`add_event` rejects, `recognize_with_engine` enforces threshold and requires an Urdu sentence before storing an utterance / marking spoken), `pages/LiveSessionPage.jsx` (`speak` only for `accepted`), `tests/test_live.py`, `tests/test_inference.py` |
| Pseudonymous signer identifiers | Responses expose user UUIDs and display names only to authorised roles; dataset rows reference `signer_id` UUID; no public endpoints expose signer emails |
| Audit trail | `security/audit.py`, append-only triggers in `models.py`, `routers/audit.py`, `tests/test_audit.py` |
| Local processing / privacy | Camera preview is local-only; home video preview is a local object URL and the demo still is bundled; no audio/video upload endpoints exist. Neural TTS (`POST /api/public/tts`) sends only the displayed phrase text and voice choice to Microsoft Edge's speech service with no account identifiers and can be disabled (`PSL_TTS_ENABLED=false`); the browser `speechSynthesis` fallback is fully local; the KRR engine is a loopback service receiving word ids only |
| Persistent accounts / public role restriction | SQLite `users` table + commit on register, seed only when empty, `UserRegister` pattern restricts public roles to `signer`/`listener`, `tests/test_auth.py`; verified across backend restart |
| Password change invalidates old tokens | `pwd` microsecond stamp in `security/tokens.py` checked by `security/deps.py`; `tests/test_auth.py`, `tests/test_security.py` |
| Transport & browser hardening | `security/headers.py`, `main.py` middleware stack, `tests/test_security.py` |

---

## 8. Test coverage of security behaviour

`backend/tests/` (38 tests, all passing):

| File | Focus |
| --- | --- |
| `test_auth.py` | Password policy, registration & duplicates, privileged self-assignment block, login/`/me` & token tampering, cookie flags, CSRF on refresh, refresh rotation & reuse detection, password change invalidates old access tokens, logout & session listing |
| `test_lockout.py` | Lockout after threshold failures, per-account lock isolation |
| `test_rbac.py` | Role matrix enforcement, signer cannot write vocabulary, collector/expert vocabulary workflow, listener restrictions, developer user-management guardrails |
| `test_2fa.py` | TOTP enrolment, login, replay rejection, recovery single use, encrypted secret at rest |
| `test_security.py` | Security headers, CORS allowlist, oversized body rejection, rate limiter, salted password hashes, production config guard, password never returned by API, microsecond-resolution password stamp |
| `test_consent_dataset.py` | Consent required for capture, video consent enforcement, withdrawal blocks capture, signer self-consent restrictions |
| `test_live.py` | Session ownership, FR-08 (non-accepted outcomes never spoken / no Urdu), read-all roles |
| `test_audit.py` | Audit rows written for key events, append-only (UPDATE/DELETE rejected), audit read permission |
| `test_public.py` | Public vocabulary endpoint needs no auth, exposes only verified rows and only the reduced `PublicVocabularyOut` fields (no reviewer/timestamps) |
| `test_inference.py` | Inference status/vocabulary, `/interpret` and `/sentence` proxies and normalisation, auth requirement, clean offline reporting, `/recognize` FR-08 (accepted / low confidence / out-of-vocabulary / no Urdu sentence), stored utterance and audit, running-session check and engine outage |

---

## 9. Known limitations and future work

- **In-memory rate limiter** is per-process; a multi-worker deployment must move counters to Redis.
- **Email verification and password reset** are modelled in configuration (`REQUIRE_EMAIL_VERIFICATION`)
  but no mail transport is wired.
- **SQLite** is used for simplicity; move to PostgreSQL for concurrent production workloads and
  manage audit immutability via DB roles/permissions plus the same triggers.
- **JWT revocation** relies on short TTLs plus the `pwd` stamp; individual access tokens are not
  revocable before expiry (by design). Session revocation blocks refresh immediately.
- **TOTP uses SHA-1** as per RFC 6238 interoperability; this is standard and not a weakness in the
  HMAC construction.
- **Recovery codes** are hashed with unsalted SHA-256 because they are high-entropy random values;
  acceptable here, but rate limiting on redemption attempts remains essential and is enabled.
- **Client-side recognition simulation** is not the security boundary for FR-08; both the simulator
  and the real ML pipeline use the backend contract. `/api/live-sessions/{id}/recognize` enforces the
  threshold for every path, including automatically detected camera sentences. The camera classifier
  runs only inside the local engine's own virtualenv (MediaPipe/OpenCV/scikit-learn); the backend
  virtualenv needs none of those packages, and the engine loads them lazily behind its HTTP API.
- **KRR engine is a local semi-trusted helper** without TLS or per-user RBAC of its own; it must
  stay on loopback or an internal network, optionally protected by the shared `PSL_API_KEY`. The
  sequence builder and `/interpret` do not persist data; only the backend stores recognised output.
- The **Vite dev proxy** is for local development only; production must serve the built assets over
  HTTPS behind a reverse proxy.
