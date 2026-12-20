# Information Security — Viva Preparation Notes (PSL2Speech)

> Use this as your revision script: read the **one-minute answer**, memorise the **threat → control** table, then practise the **Q&A bank** at the end.

---

## 1. Project in one minute

**PSL2Speech** is a bilingual (English/Urdu) web application that converts Pakistani Sign Language (PSL) word sequences into sentences and spoken Urdu. It handles sensitive, biometric-adjacent data (hand-landmark sequences and optional video clips from Deaf signers) for five roles: **Signer, Listener, Collector, Expert, Developer**. Because the data is sensitive and the system has multiple roles, it includes a full security layer:

- **Authentication:** Argon2id password hashing, password policy + history, account lockout, rate limiting, optional TOTP 2FA with recovery codes.
- **Session security:** short-lived JWT access token kept only in memory, rotating opaque refresh token in an HttpOnly cookie with reuse detection, CSRF double-submit protection.
- **Authorisation:** server-enforced RBAC with 5 roles / 22 permissions plus object-level ownership checks.
- **Web hardening:** CSP and other security headers, Pydantic validation, parameterised SQL, 2 MiB body limit, TrustedHost, same-origin CORS.
- **Accountability & privacy:** append-only audit log enforced by database triggers, server-side consent gate before capturing dataset samples, data minimisation (store landmarks, not video unless separately allowed).

**Key sentence for the viva:** *"Security is enforced on the server; the React client only mirrors permissions for user experience and is never trusted as a security boundary."*

---

## 2. Core concepts you must be able to define

| Term | Exam-ready definition | Example in PSL2Speech |
| --- | --- | --- |
| **CIA triad** | Confidentiality (only authorised readers), Integrity (data not altered improperly), Availability (systems/data usable when needed) | Passwords hashed (C), audit log triggers prevent tampering (I), health check and lockout/rate limits balance abuse vs availability (A) |
| **AAA** | Authentication (who are you?), Authorisation (what may you do?), Accounting/Auditing (what did you do?) | Login + JWT, RBAC checks, audit trail |
| **Threat / vulnerability / risk** | Threat = potential cause of harm; vulnerability = weakness; risk = likelihood × impact | Stolen refresh cookie (threat) + cookie readable by JS if not HttpOnly (vulnerability) → session hijack risk |
| **Authentication vs Authorisation** | Authentication proves identity; authorisation decides access to resources/actions | Valid JWT proves identity; `require_permission("user:manage")` decides whether the Developer may call `/api/users` |
| **Hashing vs Encryption** | Hashing is one-way (verify, cannot recover); encryption is reversible with a key | Passwords/refresh tokens/recovery codes hashed; TOTP secret encrypted with Fernet so the server can decrypt it to verify codes |
| **Symmetric vs Asymmetric crypto** | Same key for encrypt/decrypt vs public/private key pair | HS256 JWT signing is symmetric (shared secret); TLS uses asymmetric key exchange + symmetric session encryption |
| **Digital signature** | Hash of message signed with private key, verified with public key → integrity + authenticity + non-repudiation | JWT signature (HS256 uses a shared key rather than public-key signatures — mention this nuance) |
| **Salt** | Unique random value added to each password before hashing; defeats rainbow tables and makes identical passwords hash differently | 16-byte random salt per password in Argon2id |
| **TLS/HTTPS** | Encrypts transport and authenticates the server; prevents eavesdropping and tampering in transit | Production site over HTTPS; `COOKIE_SECURE=true` |
| **Defence in depth** | Multiple independent layers of controls | TLS + CSP + validation + RBAC + audit |
| **Least privilege** | Grant only the minimum access needed | Signer cannot list dataset samples; Listener has read-only permissions |
| **Fail closed** | On error/ambiguity, deny rather than allow | Production config validation refuses insecure defaults; RBAC dependency denies on missing permission |

---

## 3. Assets, trust boundaries and threat model

### 3.1 Protected assets

1. **User credentials** — passwords, password history.
2. **Session material** — access JWT, refresh tokens, MFA tokens, recovery codes.
3. **TOTP secrets** — shared second-factor secrets.
4. **Signer consent records** — legal/ethical precondition for capture.
5. **Dataset samples** — hand landmarks and optional video clips (sensitive personal data).
6. **Recognition transcripts** — conversation content.
7. **Audit trail** — non-repudiation and incident response evidence.
8. **Application secrets** — `SECRET_KEY`, JWT signing key, encryption key, DB URL.

### 3.2 Trust boundaries

```
[Untrusted browser / network]
        │ HTTPS
        ▼
[Trusted FastAPI backend: middleware → auth dependency → RBAC → routers]
        │ SQLAlchemy                    │ HTTP loopback
        ▼                               ▼
[Trusted database: SQLite locally /   [Semi-trusted KRR engine :8100]
 Neon Postgres in production]           Prolog KB → English/Urdu sentence
```

- Browser and network are **untrusted**. Everything in the SPA is public code; client-side permission checks are UX only.
- The database is trusted; access is only via SQLAlchemy parameter binding.
- The KRR engine is a helper behind loopback, reached through a server-configured URL (never user-controlled → no SSRF). Its output is treated as untrusted text: length-bounded, escaped by React, never executed or stored as HTML.
- Security headers, rate limits, body limit and TrustedHost run as middleware before route handlers.

### 3.3 STRIDE threat model (memorise one good row per letter)

| STRIDE category | Example threat | Project mitigation |
| --- | --- | --- |
| **Spoofing** | Credential stuffing / brute force; stolen refresh cookie replay | Argon2id + lockout (5 failures → 15 min) + per-IP/per-account rate limits; refresh rotation + reuse detection revokes token family |
| **Tampering** | CSRF on refresh/logout; SQL injection; malicious dataset upload without consent | SameSite cookies + CSRF double-submit header; SQLAlchemy parameterised queries; server re-checks active consent + `video_allowed` |
| **Repudiation** | Attacker deletes audit logs to hide actions | Append-only audit table with DB triggers rejecting UPDATE/DELETE; viewing audit log is itself audited |
| **Information disclosure** | XSS steals token; user enumeration; draft vocabulary leak | CSP + in-memory token + React escaping; generic login error + dummy-hash timing; public endpoint returns only verified phrases with reduced fields |
| **Denial of service** | Huge JSON bodies / login flood | 2 MiB body cap (413), Pydantic limits, sliding-window rate limits (429 with `Retry-After`), lockout |
| **Elevation of privilege** | Self-register as `developer`; Listener calls `/api/users` | Public registration schema allows only `signer`/`listener`; every route checks `require_permission`; role reloaded from DB, not trusted from JWT |

---

## 4. Authentication: passwords

### 4.1 Argon2id parameters and why

- **Algorithm:** Argon2id via `argon2-cffi`.
- **Parameters:** `time_cost=3`, `memory_cost=65536` KiB (64 MiB), `parallelism=4`, `hash_len=32`, `salt_len=16`.
- **Why Argon2id?** It is memory-hard and CPU-hard, combining data-independent (Argon2i) and data-dependent (Argon2d) memory access. This makes GPU/ASIC parallel cracking expensive, unlike fast hashes (MD5/SHA-256) or older KDFs (PBKDF2/bcrypt have lower memory cost). Password Hashing Competition winner; recommended by OWASP.
- **Salt:** unique random 16-byte salt per password → identical passwords produce different hashes → rainbow tables useless; attacker must crack each hash separately.
- **No plaintext/reversible storage:** password is never encrypted or logged; only the hash is stored.
- **`needs_rehash`:** transparently upgrades old hashes when parameters change.
- **Timing equalisation:** for a non-existent email, the server verifies against a dummy hash so response time does not reveal whether the account exists.

### 4.2 Password policy & history

- 12–128 characters; requires uppercase, lowercase, digit and symbol.
- Rejects common/predictable words, the user's email local part, name tokens, and the same character repeated three times (`aaa`).
- Server returns **all** policy violations at once (better UX; still enforced server-side, with a matching React checklist for instant feedback).
- **History:** last 3 password hashes retained; reusing a recent password is rejected.

### 4.3 Login flow (be able to draw it)

1. `POST /api/auth/login` with email + password.
2. Rate limit check (per IP and per account).
3. Look up user; verify Argon2id hash (or dummy hash if unknown).
4. On failure: increment `failed_login_attempts`; at **5** lock the account for **15 minutes**; log `auth.login.locked`; return a **generic** error.
5. Inactive account → refuse (`auth.login.disabled`).
6. If TOTP is enabled → return `{mfa_required: true, mfa_token}` where `mfa_token` is a **5-minute single-purpose JWT** that cannot be used as an access token.
7. `POST /api/auth/login/2fa` with 6-digit TOTP or recovery code → verify, check replay, rate-limit, audit.
8. On success:
   - **Access token** — HS256 JWT, 15-minute TTL, claims `sub`, `role`, `type:"access"`, `jti`, `iat`, `nbf`, `exp`, `iss`, `aud`, `pwd`.
   - **Refresh token** — opaque 48-byte random string, stored as SHA-256 hash with `family_id`, `issued_at`, `expires_at` (7 days), IP, user agent, `revoked_at`.
   - **CSRF token** — random value in `psl2s_csrf` cookie, readable by JS and echoed in `X-CSRF-Token`.
9. Cookies: refresh cookie `psl2s_refresh` has `HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/api/auth`; CSRF cookie `psl2s_csrf` is `Path=/`.

---

## 5. Session management and tokens

### 5.1 Access token vs refresh token

| Property | Access token | Refresh token |
| --- | --- | --- |
| Format | Signed JWT (HS256) | Opaque random 48 bytes |
| Lifetime | 15 minutes | 7 days |
| Where stored | JS memory only (**never localStorage/sessionStorage**) | HttpOnly cookie (JS cannot read it) |
| Where verified | Signature + claims + `pwd` stamp | SHA-256 hash compared to DB row |
| Purpose | Authorise API requests | Obtain new access token |
| Revocation | Short TTL + `pwd` stamp invalidates on password change | Revoked in DB (logout, rotation, reuse detection, logout-all) |

**Why keep the access token in memory?** XSS cannot read HttpOnly cookies, but if an access token were in `localStorage`, injected JS could exfiltrate it. In-memory storage means a page reload loses it; the SPA then silently calls `/api/auth/refresh` using the HttpOnly refresh cookie to get a fresh access token. This is why the site stays signed in after reload/tab reopen without exposing a long-lived token to JS.

**Why is the refresh cookie `Path=/api/auth`?** It is only sent to authentication endpoints, reducing exposure to other API routes.

### 5.2 Refresh rotation and reuse detection

- Every successful `POST /api/auth/refresh`:
  1. Requires CSRF pair (cookie + header) → else 403.
  2. Hashes presented refresh token and looks up the row.
  3. Unknown token → 401, clear cookies, audit `auth.refresh.unknown`.
  4. **Already-revoked token presented again** → assume theft → revoke the entire `family_id` → audit `auth.refresh.reuse_detected` → 401 and clear cookies.
  5. Valid token → revoke it, issue a new refresh token in the same family, return fresh access token, audit `auth.refresh.rotated`.
- **Why rotation?** Limits the window in which a stolen refresh token works. If the attacker and legitimate user both try to use the old token, the second use triggers reuse detection and kills the family.
- **Why hashed at rest?** A database leak does not directly give usable refresh tokens.
- **Note:** SHA-256 (not Argon2) is appropriate here because refresh tokens are already 48 bytes of high-entropy random data; slow hashing is unnecessary and would add latency on every refresh.

### 5.3 CSRF (Cross-Site Request Forgery)

- **Problem:** browser automatically attaches cookies to cross-site requests; a malicious site could trigger `/api/auth/refresh` or `/api/auth/logout` using the victim's cookie.
- **Defence used:** `SameSite=Lax` cookie + **double-submit CSRF**: a random value is stored in a non-HttpOnly cookie (`psl2s_csrf`) and must also be sent in the custom `X-CSRF-Token` header. An attacker on another origin cannot read the cookie (same-origin policy) or set custom headers cross-origin without CORS permission. Server compares the two with constant-time comparison.
- **Why is login not CSRF-protected?** Login has no existing privileged session to abuse; it creates a new session and overwrites cookies (also mitigates session fixation). Logout, logout-all, refresh and password-sensitive cookie operations are protected.
- **CORS:** production is same-origin (FastAPI serves SPA and `/api`), so no permissive cross-origin access is needed.

### 5.4 Password change & session revocation

- `POST /api/auth/change-password`: verify current password → policy/history → update hash → revoke all refresh tokens → re-issue fresh session for caller → update `password_changed_at`.
- Access tokens carry a `pwd` claim = password-changed epoch in **microseconds**. On each request, `get_current_user` compares the claim to the DB; mismatch → 401. Thus old access tokens die immediately even if issued less than a second before the change.
- `POST /api/auth/logout` revokes current refresh family entry and clears cookies.
- `POST /api/auth/logout-all` revokes every active refresh token for the user.
- `GET /api/auth/sessions` lists active sessions; `DELETE /api/auth/sessions/{id}` revokes one own session.

---

## 6. Two-factor authentication (TOTP)

- **TOTP = Time-based One-Time Password (RFC 6238)**, built on HOTP (RFC 4226): `HMAC-SHA1(secret, floor(unix_time / 30))` truncated to 6 digits.
- **Enrolment:** server generates 160-bit base32 secret → stores it **encrypted with Fernet** (symmetric authenticated encryption) → returns `otpauth://` URI for QR/manual authenticator entry → user submits a valid code to `POST /api/auth/2fa/enable` → server returns **8 single-use recovery codes**.
- **Verification:** 6 digits, 30-second period, ±1 step clock-skew window; accepted time step stored per user; any code with step `<= last_used_step` is rejected → **replay protection**. Comparison uses `hmac.compare_digest` to avoid timing leaks.
- **Recovery codes:** format `XXXXX-XXXXX` from unambiguous 32-char alphabet (~50 bits entropy), stored **hashed (SHA-256)**, marked used when redeemed. Why hashed? Like passwords, they are bearer secrets; DB leakage should not reveal usable codes.
- **Disabling 2FA** requires both password and a valid current TOTP code (prevents an attacker with a hijacked session from silently turning it off).
- **Why encrypt TOTP secret but hash passwords?** The server must recover the TOTP secret to compute HMAC codes; passwords never need recovery, so one-way hashing is correct.
- **MFA token:** after correct password, a 5-minute JWT with `type:"mfa"` bridges to the code step; it cannot call normal APIs because `get_current_user` requires `type:"access"`.

---

## 7. Authorisation: RBAC + object-level checks

### 7.1 Roles and permissions

- Five roles: **Signer, Listener, Collector, Expert, Developer**.
- 22 fine-grained permissions (e.g. `profile:read`, `session:start`, `transcript:read_all`, `vocabulary:write`, `consent:write`, `dataset:write`, `audit:read`, `user:manage`, `model:train`, `settings:manage`).
- Enforced with `require_permission(...)` / `has_all_permissions` dependencies on routes; denies are audited (`rbac.denied`).
- **Role is reloaded from the database** by `get_current_user`, not trusted from the JWT `role` claim. So a role change or deactivation takes effect immediately, even before the 15-minute token expires.
- **Least privilege examples:** Signer can start/stop own sessions and manage own consent; Listener can read sessions/transcripts and vocabulary; Collector can record consent and add dataset samples; Expert can verify vocabulary; only Developer can manage users and read audit logs.

### 7.2 Object-level (horizontal) access control

RBAC alone is not enough: two Signers both have `session:read_own`, but Signer A must not read Signer B's session.

- Sessions/transcripts: read allowed if `session:read_all`/`transcript:read_all`, otherwise only if `session.signer_id == user.id`.
- Consent: Signer may act only for own `signer_id`; collectors/developers may act for any signer.
- Dataset samples: creation needs `dataset:write` **and** active consent for that signer, plus `video_allowed` if `has_video=true`; otherwise 403 + audit `dataset.sample.blocked_no_consent`.
- Users API guardrails: cannot demote/deactivate the last active Developer; cannot deactivate or demote yourself. Prevents accidental system lockout.

### 7.3 Client-side vs server-side enforcement

- React router/sidebar mirrors permissions (`permissions.js`) only to hide irrelevant UI and improve UX.
- **Never rely on client checks:** all sensitive checks are repeated server-side on every request. A user with curl/Postman can bypass UI but still gets 403.

---

## 8. Web application security controls

### 8.1 Input validation & injection

- **SQL injection:** all DB access via SQLAlchemy ORM/query builders with bound parameters; no string-concatenated SQL.
- **Schema validation:** every request body/query is typed with Pydantic with constrained lengths, regex patterns, numeric ranges (e.g. landmark path ≤ 255 chars, clip duration 300–60,000 ms, valid email).
- **Body size limit:** middleware rejects > **2 MiB** with `413 Request Entity Too Large`.
- **XSS:** React escapes interpolated values by default; app does not use `dangerouslySetInnerHTML`; KRR/engine output rendered as text and stored truncated (≤ 500 chars, ≤ 8 words); CSP restricts scripts to `'self'`.
- **Open redirect:** no redirect endpoints.
- **SSRF:** KRR engine URL comes only from server env config (`PSL_ENGINE_URL`), not request data.

### 8.2 Security headers (applied on every response)

| Header | Value / purpose |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` — limits XSS injection and framing. |
| `X-Content-Type-Options: nosniff` | Stops MIME sniffing (e.g. treating JSON as script). |
| `X-Frame-Options: DENY` | Prevents clickjacking in iframes (legacy partner to `frame-ancestors 'none'`). |
| `Referrer-Policy: no-referrer` | Prevents leaking URLs/tokens via Referer header. |
| `Cross-Origin-Opener-Policy: same-origin` | Isolates browsing context. |
| `Cross-Origin-Resource-Policy: same-origin` | Blocks cross-origin embedding of resources. |
| `Permissions-Policy` | Camera allowed only for self (needed for sign capture). |
| `Strict-Transport-Security` | HSTS in production/HTTPS — forces HTTPS. |
| `Cache-Control: no-store` | On all `/api` responses so proxies/browser don't cache tokens or sensitive data. |
| `X-Request-ID` | Correlation ID for logs/incident response. |

### 8.3 Rate limiting & DoS resistance

- In-memory **sliding-window limiter**: per-IP and per-account buckets on login, registration, MFA verification; broad default per-IP bucket on `/api/*` (health excluded).
- Exceeded → `429 Too Many Requests` with `Retry-After` header.
- Lockout persisted on user row (**survives restarts**), unlike the in-memory rate bucket.
- **Viva nuance:** in-memory rate limits are per server instance. On Vercel serverless with multiple instances, effective global limits are approximate; a distributed store (e.g. Redis) would be needed for strict global limiting. Account lockout is in the database, so it works across instances.

### 8.4 Host, CORS and request limits

- `TrustedHostMiddleware` with an allowlist prevents Host header attacks / DNS rebinding.
- CORS is locked to configured origins with credentials; production is same-origin under Vercel so restrictive defaults suffice.
- Demo/seed data and secrets come from environment variables; production validation fails closed if insecure config is detected.

---

## 9. Auditing, accountability and privacy

### 9.1 Audit log

- Append-only `audit_logs` table records authentication, authorisation denials, admin changes, consent changes and dataset events (actor, action, target, outcome, IP, timestamp).
- **SQLite triggers reject `UPDATE` and `DELETE`** on `audit_logs` → tamper-evident against application-level mistakes/SQL injection; database-level enforcement.
- No API write endpoints for audit logs; only Developer with `audit:read` can read.
- Reading the audit log is itself audited (`audit.viewed`) → self-auditing.
- Supports **non-repudiation** and incident investigation.

### 9.2 Privacy by design (very likely viva question)

- PSL data is biometric-adjacent personal data from Deaf users.
- **Data minimisation:** pipeline stores hand landmark sequences, not raw video by default; optional video only when `video_allowed=true`.
- **Consent:** server checks an active consent record for the signer on every sample creation; withdrawal blocks capture; signers control their own consent.
- **Purpose limitation & least privilege:** only Collector/Expert/Developer roles with `dataset:read` can access dataset samples; signers cannot list the dataset.
- **Local-only processing option:** the KRR/inference engine is a loopback service in local deployment, not exposed to the internet.
- **Ethical point:** privacy and informed consent are essential for a tool serving the Deaf community; technology should not exploit or expose signers' data.

---

## 10. OWASP Top 10 mapping (quick revision)

| OWASP category | Project control |
| --- | --- |
| A01 Broken Access Control | RBAC dependencies, object-level ownership checks, last-developer guardrail, deny audited |
| A02 Cryptographic Failures | Argon2id, Fernet-encrypted TOTP secrets, hashed refresh/recovery codes, HTTPS, HSTS, Secure cookies |
| A03 Injection | SQLAlchemy bound parameters, Pydantic validation, React escaping, CSP |
| A04 Insecure Design | Threat model, consent gate, fail-closed production config, least privilege |
| A05 Security Misconfiguration | Security headers, TrustedHost, restrictive CORS, env-only secrets, `no-store` |
| A06 Vulnerable/Outdated Components | Pinned dependencies, current frameworks; mention need for regular patching/audits |
| A07 Identification & Auth Failures | Password policy/history, lockout, rate limits, TOTP 2FA, refresh rotation, generic errors, timing equalisation |
| A08 Software & Data Integrity Failures | Append-only audit triggers, CSRF on state-changing cookie endpoints, safe token handling |
| A09 Logging & Monitoring Failures | Audit trail, request ID, health endpoint, audit self-view logging |
| A10 SSRF | Engine URL fixed by server config; no user-controlled fetch targets |

---

## 11. Likely viva questions & model answers

1. **Why Argon2id and not SHA-256 or bcrypt?**
   SHA-256 is a fast general-purpose hash — billions of guesses/second on GPUs. bcrypt is slow but not memory-hard. Argon2id is memory-hard (64 MiB) and time-hard (3 iterations) with parallelism, so large-scale parallel cracking requires huge memory/GPU resources; it is the modern OWASP-recommended password KDF, and its `id` variant balances side-channel and GPU-attack resistance.

2. **If the database is stolen, what can the attacker get?**
   Password hashes (must crack Argon2id per password, salts defeat rainbow tables), SHA-256 hashes of high-entropy refresh tokens and recovery codes (not directly usable), Fernet ciphertext of TOTP secrets (needs encryption key), audit logs, and landmark data. They do **not** get plaintext passwords, plaintext refresh tokens, or plaintext TOTP secrets unless the separate secret key is also compromised.

3. **Why store access tokens in memory instead of localStorage?**
   `localStorage` is readable by any JavaScript on the origin, so an XSS bug could exfiltrate a long-lived credential. An in-memory token disappears on reload; the HttpOnly refresh cookie restores the session safely. CSP further reduces XSS likelihood.

4. **What happens if a refresh token is stolen and used?**
   Tokens rotate on every refresh. If the attacker uses the stolen token first, the legitimate user's next refresh presents an already-revoked token → reuse detection revokes the entire family, forcing both parties to re-authenticate. If the legitimate user refreshes first, the attacker's copy is already revoked and triggers the same detection. Either way the theft window is limited.

5. **Why does logout only revoke the refresh token? What about existing access tokens?**
   Access tokens are stateless JWTs with a short 15-minute TTL; they cannot be individually revoked without a denylist. The security trade-off is a short exposure window. On password change, the `pwd` stamp invalidates all existing access tokens immediately. Logout-all revokes all refresh tokens. (Mention a token denylist as a possible enhancement.)

6. **How do you prevent CSRF?**
   `SameSite=Lax` cookies + double-submit CSRF token: a random value in a readable `psl2s_csrf` cookie must match the `X-CSRF-Token` header on refresh/logout/logout-all. A cross-origin attacker cannot read the cookie or add the custom header without CORS permission. Same-origin deployment avoids permissive CORS.

7. **How does TOTP work and how do you stop code replay?**
   TOTP = HMAC-SHA1(secret, time-step) truncated to 6 digits, 30-second step, ±1 step tolerance. The server records the accepted step per user and rejects any code from a step ≤ last accepted step, so the same code cannot be reused. The MFA step is rate-limited and audited.

8. **Why encrypt TOTP secrets but hash passwords and recovery codes?**
   TOTP verification requires the plaintext secret to compute HMAC, so it must be reversible → authenticated encryption (Fernet). Passwords only need comparison, and recovery codes only need validation → one-way hashes; less breach impact.

9. **What is the difference between authentication and authorisation in your app?**
   Authentication is login/2FA/JWT verifying who the user is. Authorisation is `require_permission` + ownership checks deciding whether that user may perform an action (e.g. only Developer can manage users; only session owner or `*_read_all` role can read a transcript).

10. **Can a user change their own role by editing the JWT or calling the API?**
    No. The JWT signature prevents client modification (HS256 secret only on server). Public registration restricts role to `signer`/`listener`. Role changes go through a Developer-only endpoint, and the server reloads the role from the database rather than trusting the token claim.

11. **Why does the server reload the user and role on each request?**
    To make deactivation and role changes immediate; a JWT remains valid for up to 15 minutes, so trusting stale claims would allow a demoted or disabled user to keep old privileges.

12. **How do you prevent user enumeration?**
    Generic login error ("Invalid email or password") for unknown user vs wrong password, dummy-hash verification for unknown emails to equalise timing, registration conflict wording that doesn't reveal more than necessary, and lockout messages that do not confirm account existence. Note: registration inherently reveals whether an email is taken; this is a documented trade-off.

13. **Why is the audit log append-only and how is it enforced?**
    Repudiation is a STRIDE threat; an attacker with app access shouldn't be able to erase evidence. Database triggers abort any `UPDATE`/`DELETE` on `audit_logs`; the API has no update/delete endpoints; only Developer-read is allowed and that read is itself logged.

14. **What is the consent gate?**
    Before a dataset sample is stored, the server checks there is an active (non-withdrawn) consent record for that signer and, if video is included, that `video_allowed` is true. Otherwise 403 and an audit event `dataset.sample.blocked_no_consent`. This enforces informed consent server-side, not just as a UI checkbox.

15. **How does CSP help if React escapes output?**
    Defence in depth: escaping prevents normal XSS, but CSP blocks inline/third-party script execution even if a bug slips through. It restricts `script-src 'self'`, `frame-ancestors 'none'`, `connect-src 'self'`, etc.

16. **What is clickjacking and how is it prevented?**
    Tricking a user into clicking invisible framed content. `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'` prevent the site being framed.

17. **Where are secrets stored and how are they managed in production?**
    Not in source control. Locally in `.env` (gitignored); on Vercel as encrypted environment variables (secret values hidden, `[SENSITIVE]` on pull). Production config validates required security settings (e.g. secure cookies, trusted hosts) and fails closed if unsafe.

18. **What is the weakest part / limitation of your security design?**
    Be honest and analytical: (a) rate limiting is in-memory, so across serverless instances limits are per-instance rather than global — a shared store like Redis would be stronger; (b) access tokens cannot be revoked before TTL except on password change; (c) seeded demo accounts with a known password must be removed/changed for real launch; (d) external KRR/ML engine disabled in cloud means recognition is simulated; (e) no email verification/account recovery email flow; (f) frontend dependency/XSS risk always exists but is mitigated by CSP. Showing awareness scores well.

19. **Does the app use symmetric or asymmetric crypto?**
    Both, depending on purpose: Argon2id (password KDF, one-way), SHA-256 (token hashing), Fernet (symmetric AES-based authenticated encryption for TOTP secrets), HMAC-SHA1 (TOTP), HS256 (symmetric JWT signing shared secret), and TLS (asymmetric handshake + symmetric record encryption) in transit.

20. **What would you improve next?**
    Move rate limiting to Redis/Upstash for global limits; add access-token denylist/refresh-family binding for high-risk actions; email verification and secure account recovery; automated dependency scanning/SAST in CI; WebAuthn/passkeys as stronger phishing-resistant MFA; rotate secrets and remove demo seeding in production; add WAF/monitoring alerts on audit events.

---

## 12. Last-minute flashcards

- **Argon2id:** 64 MiB, 3 iterations, 4 lanes, 32-byte hash, 16-byte salt.
- **Access token:** JWT HS256, 15 min, memory only, claims incl. `pwd`.
- **Refresh token:** 48-byte opaque, 7 days, HttpOnly + SameSite=Lax + Secure + Path `/api/auth`, SHA-256 at rest, rotating family + reuse detection.
- **CSRF:** double-submit cookie `psl2s_csrf` + `X-CSRF-Token` on refresh/logout/logout-all.
- **Lockout:** 5 failures → 15 min.
- **TOTP:** RFC 6238, 30 s, 6 digits, ±1 step, step replay tracking, Fernet-encrypted secret, 8 hashed recovery codes.
- **RBAC:** 5 roles, 22 permissions, server-side dependency, role from DB, object ownership checks.
- **Audit:** append-only DB triggers; viewing audit is audited.
- **Headers:** CSP, nosniff, DENY framing, no-referrer, COOP/CORP, HSTS, no-store, X-Request-ID.
- **Privacy:** consent gate server-side, landmarks not video, `video_allowed` flag, data minimisation.
