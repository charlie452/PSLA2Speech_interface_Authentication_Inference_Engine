# PSL2Speech — Secure Web Application

Full-stack implementation of the **PSL2Speech** interface: sentence-level Pakistani Sign Language (PSL)
recognition with Urdu text and speech, wrapped in a security layer built for an Information Security
semester project.

| Layer | Technology |
| --- | --- |
| Frontend | React 18 + React Router 6 + Vite 6 (plain CSS design system, no UI kit) |
| Design | Figma Make “PSL2Speech Website” folk-art / bilingual theme across the public home, auth screens and workspace |
| Backend | FastAPI + SQLAlchemy 2 + SQLite (`backend/psl2speech.db`) |
| Inference | PSL prototype in `..\psl_prototype_final\psl_prototype` — MediaPipe landmarks + Extra-Trees classifier (21 camera-recognisable words) + Prolog KRR engine (25-word vocabulary) called over HTTP on port 8100 |
| Auth & security | Argon2id, JWT access tokens, rotating refresh cookies + CSRF, TOTP 2FA, RBAC, lockout, rate limits, append-only audit log |

> **Design:** the public translator home (`/`) is the **“PSL2Speech Website”** Figma Make design:
> ivory `#f8f5ea` canvas, royal indigo `#354779`, stitched paper cards, maroon and marigold accents,
> Playfair Display + Poppins + Inter + Noto Nastaliq Urdu, hand-drawn folk ornaments and bilingual
> English/اردو copy. The same visual language now themes the login/register screens, the workspace
> shell and every prototype page. See [Design & the Figma translator home](#design--the-figma-translator-home).

---

## Table of contents

1. [What is implemented](#what-is-implemented)
2. [Project layout](#project-layout)
3. [Quick start](#quick-start)
4. [Database & new users](#database--new-users)
5. [Demo accounts](#demo-accounts)
6. [Navigating the application](#navigating-the-application)
7. [Frontend guide](#frontend-guide)
8. [Backend guide](#backend-guide)
9. [Tests](#tests)
10. [Configuration reference](#configuration-reference)
11. [Production checklist](#production-checklist)
12. [Security documentation](#security-documentation)
13. [Design & the Figma translator home](#design--the-figma-translator-home)
14. [Troubleshooting](#troubleshooting)

---

## What is implemented

### User-facing features

- **Public translator home (`/`)** — the Figma “PSL2Speech Website” screen, open to guests and
  signed-in users alike:
  - **PSL Live Camera panel** framed with folk flowers: shows a bundled demo still or a local video
    file preview (chosen in the browser, never uploaded), with Mirror, Lighting and Slow Motion
    toggles.
  - **Sign to Speech paper card** with the Urdu phrase, roman/English label, waveform, **Speak Aloud**
    (natural Pakistani Urdu neural voice from the backend `POST /api/public/tts`, so pronunciation
    does not depend on the device's installed voices; Women's / Men's picks `ur-PK-UzmaNeural` or
    `ur-PK-AsadNeural`, Slow Motion lowers the rate, and if the service is unreachable the browser's
    local `speechSynthesis` voice takes over), and **Copy Text** / **Save Speech** (downloads a `.txt`).
  - **Quick Talk strip** of the six ranked everyday phrases, **Sign Dictionary** search dialog,
    **Two-Way Chat** (signer quick chips + listener text replies matched to a suggested sign reply),
    **Cultural Stories** with “say this phrase”, **EN / اردو** language toggle, mobile menu, and
    **Get Started** (`/register` for guests, `/dashboard` when signed in).
  - Phrases are loaded from the unauthenticated `GET /api/public/vocabulary` endpoint (expert-verified
    entries only) with a built-in offline fallback list. Signed-in **signers, collectors and
    developers** can also record selected demo phrases through the normal live-session API
    (`model_version: "translator-home-demo"`, outcome `accepted`, confidence `0.95`); the session is
    reused if one is already running and stopped when you leave the page.
- **Authentication** — register (Signer or Hearing Listener only), sign in, sign out, sign out of all
  devices, password change with strength checklist, optional TOTP two-factor authentication with QR
  enrolment and single-use recovery codes, active-session management.
- **Role-based dashboard** — a role-aware landing page with quick actions, recent live sessions,
  low-confidence / out-of-vocabulary items that need review, a security posture summary, and the
  seven-stage recognition pipeline overview.
- **Live session page** — start/stop a live recognition session and detect signs from the camera in
  real time:
  - With the camera on and a session running, the page streams JPEG frames to the local backend and
    PSL engine, which extracts landmarks, segments each sign and returns the top-3 words. Signs
    accumulate on screen with a sentence preview and are recorded automatically after a short pause
    (or immediately with **Send now**).
  - Accepted results show gloss chips + Urdu text and are spoken aloud with the backend's neural
    Urdu voice (browser voice only as an offline fallback).
  - `Low confidence` / `Unknown sign` results are logged but **never spoken** (FR-08).
  - Simulation buttons (`Simulate sign`, `Low confidence`, `Unknown sign`) remain available for
    demos without a camera. Each event records per-stage timings against the ≤ 2 s latency target.
    Past sessions and transcripts are reviewable by listeners, experts, collectors and developers.
- **Inference engine integration** — the Live session page has an **Inference engine** card that
  talks to the PSL prototype (`psl_prototype_final`) running as a local service:
  - Shows **Online/Offline** status, the engine URL and its 25-word vocabulary with Urdu labels.
  - **Build sentence** sends the selected words (max 8) to the Prolog knowledge base and displays
    the English sentence, Urdu sentence, semantic frame, whether KRR re-ranked the words and any
    unused words.
  - **Record in session** sends a top-1 candidate list to
    `POST /api/live-sessions/{id}/recognize`; the backend calls the engine, persists the event and
    utterance (FR-08 enforced: below-threshold or unknown words never store Urdu text or speech)
    and the sentence appears in the live transcript with its `krr+sentence` latency.
  - Real-time camera detection uses the engine's trained Extra-Trees model
    (`models/psl_model.joblib`) and MediaPipe. The engine needs its ML packages installed with
    `psl_prototype_final\psl_prototype\setup.bat` (creates the engine `venv`); `run_engine.ps1`
    picks that virtualenv automatically. If the packages are missing, the engine still builds KRR
    sentences and the live page shows a clear "detection unavailable" notice; the rest of the app
    keeps working.
- **Vocabulary management** — browse the sentence-level vocabulary (code, gloss sequence, Urdu text,
  domain, review status); collectors add/edit entries (editing resets review to pending); PSL experts
  verify or request a correction with an optional note.
- **Consent & dataset** — signers grant or withdraw their own recording consent and choose whether
  video storage is allowed; collectors record/withdraw consent for signers and capture landmark
  samples (with optional video only when consent permits); experts and developers get read-only access
  to consent states and stored samples. The API enforces the consent gate on every capture.
- **User administration** (Developer) — list/search/filter accounts, change roles across the five SRS
  actors, activate/deactivate accounts, with guardrails for the last developer and self-deactivation.
- **Audit log** (Developer) — filterable append-only view of authentication, authorisation,
  administration, consent and dataset events with outcome badges and source IP.
- **Security centre** (everyone) — profile name, password change, TOTP setup/disable, recovery codes,
  active sessions, revoke individual sessions or sign out everywhere.

### Security controls

See [`docs/SECURITY.md`](docs/SECURITY.md) for the full threat model and control matrix. Summary:

- Argon2id password hashes (64 MiB, 3 iterations, 4 lanes) and a password policy (length ≥ 12 with
  upper/lower/digit/symbol, no personal info, common-password blocklist) plus last-3-password history.
- Short-lived (15 min) JWT access tokens kept **in memory only** (never `localStorage`), validated
  with issuer, audience, `jti`, and a `pwd` timestamp stamp that invalidates tokens after a password
  change.
- Opaque 48-byte refresh tokens stored **hashed** (SHA-256) in the database, delivered in an
  `HttpOnly`, `SameSite=Lax` cookie scoped to `/api/auth`, rotated on every use with **reuse
  detection**: replaying a consumed token revokes the whole token family.
- CSRF double-submit protection on refresh / logout / logout-all (`psl2s_csrf` cookie echoed in
  `X-CSRF-Token`).
- TOTP (RFC 6238) two-factor authentication with Fernet-encrypted secrets at rest, replay protection
  per time step, and 8 hashed single-use recovery codes; a short-lived single-purpose MFA token
  bridges the password and code steps.
- RBAC with 5 roles and 22 fine-grained permissions, enforced by FastAPI dependencies and mirrored
  in the React router/sidebar.
- Account lockout (5 failures → 15 min) with generic error messages and dummy-hash timing
  equalisation against user enumeration; in-memory sliding-window rate limits per IP and per account
  for login, registration and MFA.
- Security headers on every response: CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`,
  COOP/CORP, Permissions-Policy (camera self only), HSTS when HTTPS/secure cookies, `no-store` on
  API responses, `X-Request-ID` correlation.
- Trusted-host allowlist, CORS allowlist with credentials, 2 MiB request body cap, Pydantic schema
  validation on every input.
- Append-only audit log protected by SQLite triggers that reject UPDATE/DELETE; viewing the log is
  itself audited (`audit.viewed`).
- Consent-gated dataset storage: capture requires an active consent record (else HTTP 403 and a
  `dataset.sample.blocked_no_consent` audit entry); video samples additionally require
  `video_allowed`.

### What is simulated (by design of the demo)

Real-time sign detection (camera → MediaPipe landmarks → Extra-Trees classifier) runs in the PSL
prototype (`psl_prototype_final`) on port 8100 and is used by the Live session page when its engine
virtualenv is set up. The prototype's trained model covers the 21 camera-recognisable words in
`models/psl_model.joblib`; signs without camera training clips (`salam`, `thanks`, `water`,
`goodbye`) can still be typed with the engine's word chips. The sentence understanding half is real
too: recognised or selected words go to the prototype's Prolog KRR engine and the returned English +
Urdu sentence is stored and spoken. The simulator buttons on the live page (`Simulate sign`,
`Low confidence`, `Unknown sign`) are a client-side walkthrough of the seven pipeline stages and
persist their resulting events to the real backend so that the transcript, FR-08 behaviour, audit
and RBAC can be demonstrated without a camera. On the public translator home, choosing a phrase is a
phrase-playback demo: it never claims automatic sign recognition, and the optional home recording
only stores the chosen sentence as an accepted demo event (`translator-home-demo`) for signed-in
roles allowed to start sessions. The backend endpoints accept real recognition events unchanged.

---

## Project layout

```
PSL2Speech_Web/
├── README.md                     ← you are here
├── start_all.cmd / .ps1          ← opens backend, engine and frontend in three windows
├── run_backend.cmd / .ps1        ← FastAPI on :8000 (SQLite data persists in backend\psl2speech.db)
├── run_engine.cmd / .ps1         ← PSL prototype KRR engine on :8100
├── run_frontend.cmd / .ps1       ← Vite dev server on :5173
├── docs/
│   ├── SECURITY.md               ← threat model, controls, rubric mapping
│   └── API.md                    ← REST endpoint reference
├── backend/
│   ├── requirements.txt
│   ├── .env.example
│   ├── app/
│   │   ├── main.py               ← FastAPI app, middleware stack, routers, startup migrations
│   │   ├── config.py             ← pydantic-settings configuration + prod guard
│   │   ├── database.py           ← engine/session + lightweight SQLite column migrations
│   │   ├── models.py             ← SQLAlchemy models incl. audit triggers
│   │   ├── schemas.py            ← Pydantic request/response models & password policy
│   │   ├── seed.py               ← demo accounts, 32 phrases, consent, samples, session (+ backfill)
│   │   ├── security/             ← password, token, TOTP, RBAC, audit, rate limit, headers, cookies, deps
│   │   ├── services/psl_engine.py← HTTP client for the PSL prototype KRR engine (:8100)
│   │   └── routers/              ← auth, users, audit, vocabulary, dataset, live, meta, public, inference
│   └── tests/                    ← pytest suite (38 tests, incl. test_public.py + test_inference.py)
└── frontend/
    ├── package.json
    ├── vite.config.js            ← dev/preview proxy /api → 127.0.0.1:8000
    ├── index.html                ← page shell + Google Fonts (Playfair, Poppins, Inter, Nastaliq Urdu)
    ├── .env.example
    ├── public/psl-demo.png       ← bundled demo presenter still for the home camera panel
    └── src/
        ├── main.jsx / App.jsx    ← providers + routes (public home, auth, protected workspace)
        ├── styles.css            ← base design system (tokens, layout, components)
        ├── theme.css             ← Figma folk-art theme layer applied to auth + workspace screens
        ├── home/                 ← public translator home (Figma Make design)
        │   ├── HomePage.jsx      ← behaviour: public vocabulary, TTS, dialogs, chat, stories, demo recording
        │   ├── home.css          ← scoped Tailwind-style utility CSS for .figma-home
        │   ├── home-extra.css    ← interactive states, dialog panels, chat, stories, connection bar
        │   └── artwork.js        ← hand-drawn SVG ornaments, folk camera frame, hand poses, icons
        ├── context/              ← AuthContext, ToastContext
        ├── lib/                  ← api.js (in-memory token, CSRF, refresh), permissions, nav, format
        ├── components/           ← AppShell, AuthLayout, RequireAuth, ui primitives, Icon, Logo, Folk, PasswordChecklist
        └── pages/                ← Login, Register, Dashboard, LiveSession, Vocabulary, Dataset, Users, Audit, Security, NotFound
```

---

## Quick start

Prerequisites: **Python 3.11+** (tested on 3.12/3.13), **Node.js 20+** (tested on Node 22.24) and,
for the inference engine, **SWI-Prolog** (`swipl` on PATH). The backend virtualenv and frontend
`node_modules` are already present in this checkout.

### Easiest: one command

From `PSL2Speech_Web\` run (or double-click `start_all.cmd`):

```powershell
.\start_all.cmd
```

This opens three PowerShell windows — **backend :8000**, **KRR inference engine :8100** and
**frontend :5173** — using `-ExecutionPolicy Bypass` so it works even when PowerShell script
execution is disabled on the machine. Leave all three windows open and visit
<http://localhost:5173/>. The `run_*.cmd` wrappers also launch their `.ps1` scripts with
`-ExecutionPolicy Bypass`, so use the `.cmd` files if double-clicking a `.ps1` is blocked.

### Or start each part manually

**1. Backend (terminal 1) — the database**

```powershell
cd PSL2Speech_Web
.\run_backend.cmd          # .cmd wrapper launches the .ps1 with -ExecutionPolicy Bypass
```

- API base: <http://127.0.0.1:8000/api>
- Interactive docs: <http://127.0.0.1:8000/api/docs>
- Health check: <http://127.0.0.1:8000/api/health> (shows `"database": "ok"`)
- On first start the SQLite database `backend\psl2speech.db` is created and seeded with the five
  demo accounts, 32 vocabulary sentences, consent and dataset samples.
- **Every registered user is written to this file** (Argon2id password hash, name, role, timestamps)
  and stays there across backend restarts. It is a real SQLAlchemy-managed SQLite database — see
  [Database & new users](#database--new-users).

**2. Inference engine (terminal 2) — PSL prototype KRR service**

```powershell
cd PSL2Speech_Web
.\run_engine.cmd
```

Runs `..\psl_prototype_final\psl_prototype\api\server.py` on <http://127.0.0.1:8100>. It prefers
the engine's own virtualenv (`psl_prototype_final\psl_prototype\venv`, created by `setup.bat` in
that folder), which includes MediaPipe, OpenCV and scikit-learn needed for real-time camera
detection. If that venv does not exist it falls back to the backend virtualenv: KRR sentence
building still works, but the live page reports that camera detection is unavailable (503) until
`setup.bat` has been run. Check <http://127.0.0.1:8100/health> → `{"status":"ok"}`. The backend
reads its URL from `PSL_ENGINE_URL` (default `http://127.0.0.1:8100`). To require a shared key, set
`$env:PSL_API_KEY = "your-long-random-key"` before `.\run_engine.cmd` and put the same value in
`PSL_ENGINE_API_KEY` in `backend\.env`. If the engine is not running the website still works; the
Live session engine card simply shows **Offline** and camera detection pauses with a clear notice.

**3. Frontend (terminal 3)**

```powershell
cd PSL2Speech_Web
.\run_frontend.cmd         # adds the portable Node path automatically if npm is not on PATH
```

Or manually:

```powershell
$env:Path = "D:\Temp\opencode\node-v22.24.0-win-x64;$env:Path"   # only if npm is not on PATH
cd PSL2Speech_Web\frontend
npm.cmd run dev
```

Open <http://localhost:5173>. Vite proxies `/api` to `http://127.0.0.1:8000`, so the browser sees a
single origin and the `HttpOnly` refresh cookie works without cross-site complications.

### 4. Production-style preview (optional)

```powershell
cd PSL2Speech_Web\frontend
npm.cmd run build      # outputs dist/
npm.cmd run preview    # serves dist/ on http://localhost:4173 with the same /api proxy
```

To host the frontend and API on different origins, set `VITE_API_URL` in `frontend/.env` to the API
origin, add that frontend origin to `ALLOWED_ORIGINS` in `backend/.env`, and enable HTTPS +
`COOKIE_SECURE=true` so the `SameSite` cookies travel.

---

## Database & new users

PSL2Speech uses a **persistent SQLite database** at `backend\psl2speech.db`, managed through
SQLAlchemy. It is a real database file, not in-memory state: every account and every row written by
the application survives backend restarts and machine reboots.

- **What is stored:** `users` (email, full name, role, active flag, Argon2id password hash, password
  change time), password history, refresh tokens, recovery codes, TOTP settings, consent records,
  dataset samples, vocabulary entries, live sessions, recognition events, utterances, stage timings
  and the append-only audit log.
- **New registrations:** `POST /api/auth/register` (the `/register` page) accepts only the `signer`
  and `listener` roles, hashes the password with Argon2id, writes the user row plus an
  `auth.register.success` audit entry, and commits immediately. The account can sign in right away
  and after any later backend restart. Privileged roles (`collector`, `expert`, `developer`) can
  only be granted by a Developer from **Users & roles**.
- **Startup behaviour:** `create_all` plus lightweight additive column migrations run on every
  start, and demo seeding runs **only when the `users` table is empty**. Restarting the backend
  never wipes or overwrites registered accounts. For a quick check, call `GET /api/health` and
  confirm `"database": "ok"`, register a user at `/register`, stop and restart the backend, then
  sign in with the same email and password.
- **Inspecting the file:** open it read-only, for example with Python:
  `python -c "import sqlite3; print(sqlite3.connect(r'backend\\psl2speech.db').execute('select email, role from users').fetchall())"`.
  Back up the file when the backend is stopped.
- **Resetting:** delete `backend\psl2speech.db` only when you deliberately want a clean demo. That
  removes **all registered accounts and all recorded sessions/consents/datasets**; the next start
  recreates the five demo accounts and seed data. Tests use a separate `backend\tests\test_psl2s.db`
  and never touch the main database.

---

## Demo accounts

Seeded on first run when `SEED_DEMO_DATA=true` (the default in development). All accounts share the
password **`Demo-Str0ng-Pass!2026`** and use the reserved `.test` domain.

| Role | Email | What they can do |
| --- | --- | --- |
| Signer | `signer@psl2speech.test` | Manage own consent, start/stop own live sessions, view own transcripts, browse vocabulary |
| Hearing Listener | `listener@psl2speech.test` | View all sessions and transcripts, vocabulary, dashboard |
| Data Collector | `collector@psl2speech.test` | Record/withdraw consent, capture dataset samples, manage vocabulary, view all sessions |
| PSL Expert | `expert@psl2speech.test` | Verify or request correction on vocabulary entries, read consent and dataset |
| Developer | `developer@psl2speech.test` | Everything: user management, audit log, dataset, vocabulary, live sessions, 2FA |

The login page lists these accounts in a collapsible panel; clicking one fills the form. New
registrations can only choose **Signer** or **Hearing Listener** — privileged roles are assigned by a
Developer from **Users & roles**.

Seed data also includes 32 vocabulary sentences (18 expert-verified, 14 pending review; the top six
carry Quick Talk ranks and roman/English labels), an active consent record for the signer allowing
landmarks and video, 4 dataset samples (2 with video), and one stopped live session with 3
recognition events (accepted, low-confidence, out-of-vocabulary).

To reset the demo, stop the backend, delete `backend\psl2speech.db`, and start it again. **Warning:**
this also deletes every account created through `/register` and all recorded sessions, consents and
dataset samples — back up the file first if you want to keep them. On startup the backend also
applies lightweight additive SQLite migrations and backfills the new `roman_text` / `english_text` /
`quick_talk_rank` columns for existing demo databases.

---

## Navigating the application

### Routes

| Route | Who can open it | Purpose |
| --- | --- | --- |
| `/` | public (guests and signed-in users) | Figma “PSL2Speech Website” translator home: Live Camera panel, Sign to Speech card, Quick Talk, Sign Dictionary, Two-Way Chat, Cultural Stories, EN/اردو toggle; Get Started → `/register` (guest) or `/dashboard` (signed in) |
| `/login` | public | Sign in (with optional MFA step) in the folk-art auth layout |
| `/register` | public | Create Signer or Listener account, then auto sign-in |
| `/dashboard` | any signed-in user | Role-aware overview, posture, pipeline, recent sessions |
| `/live` | Signer, Collector, Developer (+ read-only Listener/Expert) | Live session with KRR inference-engine panel, transcript, session history |
| `/vocabulary` | all signed-in users (edit: Collector; verify: Expert) | Sentence vocabulary & expert review |
| `/dataset` | Signer (own consent), Collector (full), Expert/Developer (read) | Consent register, sample capture, stored samples |
| `/users` | Developer | Role assignment, account activation |
| `/audit` | Developer | Filterable audit trail |
| `/security` | any signed-in user | Profile, password, 2FA, sessions |
| `*` | everyone | Folk-art 404 page with shortcuts to the translator and dashboard/sign-in (rendered inside the workspace shell when signed in) |

The sidebar only shows pages your role can use, and every protected route re-checks permissions on
the client (`RequirePermission`) while the backend independently enforces the same rules. A user who
types a forbidden URL sees a "You don't have access" screen, not the page.

**Where to click:** the public home is the site root. From anywhere in the workspace, the **Translator
home** button in the sidebar, the **Translator** pill in the top bar, and the dashboard hero all link
back to `/`. The auth pages link back to the translator home from the hero header. Inside the home,
the header **Sign Dictionary / Two-Way Chat / Cultural Stories** buttons (desktop) or the hamburger
menu (narrow screens) open the matching dialog; clicking the logo or **Live Translator** returns to
the camera panel.

### Suggested demo walkthrough (for a presentation)

1. **Open `/` as a guest** → show the folk-art translator home loading verified phrases from
   `/api/public/vocabulary`; pick a Quick Talk tile (e.g. *Thank You*), press **PLAY** to hear the
   Urdu phrase, try **Copy Text** / **Save Speech**, switch **EN / اردو**, open **Sign Dictionary**
   and search “water”, send a reply in **Two-Way Chat**, and try a story in **Cultural Stories**.
2. **Create account / Get Started** → the header CTA goes to `/register` for guests; show the
   password checklist and the two permitted roles (Signer, Hearing Listener).
3. **Sign in as Developer** → tour the Dashboard; note the security posture card, recent sessions and
   pipeline card. Return to `/` from the **Translator home** button and choose two Quick Talk tiles:
   the footer bar shows the demo session recording (`Connected as … · N demo phrase(s) recorded`).
   Open the workspace again — the live session `translator-home-demo` is stopped and visible in
   **Live session → Session history**.
4. **Security & profile** → enable two-factor authentication (scan the QR with any TOTP app, or
   enter the setup key), save the recovery codes, sign out, and sign back in with password + code.
5. **Users & roles** → promote a listener to Data Collector, try to demote the last developer
   (blocked), deactivate an account.
6. **Audit log** → filter by `auth.login.success` or `user.role_changed` to show the trail.
7. **Live session** → start a session, run "Simulate sign" (Urdu appears and is spoken with the backend's neural Urdu voice), "Low confidence" (Urdu withheld and **not** spoken), "Unknown sign"
   (out-of-vocabulary). In the **Inference engine** card pick e.g. `i`, `sick`, `doctor`, `help`,
   press **Build sentence** to show the KRR English + Urdu sentence, then **Record in session** to
   add it to the transcript with its `krr+sentence` latency. Stop the session and reopen it from
   history.
8. **Register a new account** → sign out, open `/register`, create a Signer or Listener account, and
   note that you land signed in on the dashboard. Stop and restart the backend (`run_backend.cmd`),
   then sign out and sign back in with the new email and password — the account is still there
   because it lives in `backend\psl2speech.db`.
9. **Sign in as Signer** → Dashboard, Live (own session), Consent & privacy → withdraw consent.
10. **Sign in as Collector** → Dataset & consent → try capturing for the signer without active
    consent (blocked with a clear message, and the blocked attempt appears in the audit log).
11. **Sign in as Expert** → Vocabulary → verify or request a correction; confirm editing resets the
    review status to pending.
12. **Sign in as Listener** → confirm read-only access to sessions/transcripts and that the dataset
    and admin pages are hidden and forbidden by URL.

---

## Frontend guide

- **Token handling** (`src/lib/api.js`): the access token lives in a module variable (memory only).
  On page load `AuthProvider` calls `POST /api/auth/refresh` (with the CSRF header echoed from the
  cookie) to obtain a fresh token; on a 401 the wrapper refreshes once and retries the request.
  When refresh fails, `onSessionExpired` clears the user and protected routes redirect to `/login`.
- **Auth context** (`src/context/AuthContext.jsx`) exposes `user`, `can(permission)`, `login`,
  `loginMfa`, `refreshUser`, `applySession`, `logout`, `logoutAll`.
- **Permissions mirror** (`src/lib/permissions.js`) is the client-side copy of the backend role
  matrix used for navigation and route guards. It is a UX aid only; the backend is authoritative.
- **Styling** — `src/styles.css` holds the base design tokens and all layout/component classes.
  `src/theme.css` (imported right after it in `main.jsx`) applies the Figma folk-art theme: ivory
  canvas `#f8f5ea`, royal indigo `#354779`, stitched paper cards `#fff8e9`, maroon rose `#a44e69`,
  marigold gold `#e9c373`, Playfair Display headings, Poppins UI labels, Inter body and Noto
  Nastaliq Urdu for Urdu. The public home is scoped under `.figma-home` (`src/home/home.css` +
  `home-extra.css`). Fonts are loaded in `index.html` from Google Fonts with system fallbacks.
- **Accessibility**: semantic landmarks, labelled form controls, visible focus rings, `aria-label`
  on icon-only buttons, live regions for toasts, keyboard-operable modals/dialogs (native
  `<dialog>` on the home, backdrop/Escape handling in the workspace), reduced-motion support.

### Design & the Figma translator home

The Figma Make **“PSL2Speech Website”** export supplied the visual layout, folk-art imagery and
bilingual copy for the public translator home. Its runtime script was not recoverable, so the
interactive behaviour below is implemented in React in `src/home/HomePage.jsx` while keeping the
exported layout and styling intact.

**Design language shared by every screen**

- Palette: ivory canvas `#f8f5ea`, royal indigo `#354779` / deep `#2b3a63`, stitched paper `#fff8e9`,
  ink `#282735`, maroon rose `#a44e69`, marigold gold `#e9c373` / `#f3d998`, sage `#7c9548`, sky
  `#c4e0e9`.
- Type: Playfair Display headings, Poppins UI labels and buttons, Inter body copy, Noto Nastaliq
  Urdu for Urdu lines (`lang="ur" dir="rtl"`).
- Motifs: dashed “stitch” inner borders on cards, the auth card, the hero and the 404 card;
  hand-drawn SVG ornaments (mandala, star, trim, folk camera frame, floral corners, hand poses,
  waveform) and a subtle dotted paper background.

**How it is organised**

| File | Role |
| --- | --- |
| `src/styles.css` | Base tokens and every layout/component class (forms, shell, pages, tables, modals). Tokens were switched to the Figma palette and headings to Playfair. |
| `src/theme.css` | Imported after `styles.css`; reskins buttons, inputs, cards, pills, banners, toasts, modals, tables, the auth pages, sidebar/topbar, dashboard, live session, vocabulary, dataset, users, audit, security and 404. |
| `src/home/HomePage.jsx` | Interactive public translator home (Figma Make screen). |
| `src/home/home.css` | Flattened, scope-prefixed (`.figma-home`) copy of the export's Tailwind v4 utility CSS. |
| `src/home/home-extra.css` | States and panels the static export could not contain: pressed toggles, dialog panels, chat, stories, connection bar, themed scrollbar, mobile menu, focus rings. |
| `src/home/artwork.js` | Raw SVG strings (`ART`): nav icons, hero ornaments, folk camera frame, hand poses, icons. |
| `src/components/Folk.jsx` | `FolkMandala`, `FolkTrim`, `FolkStar` ornaments used by `AuthLayout`, the sidebar and the 404 page. |
| `AuthLayout.jsx`, `AppShell.jsx`, `Logo.jsx` | Royal-indigo hero + stitched paper auth card; royal-indigo sidebar with gold active item and ivory top bar; Playfair wordmark with the Urdu tagline. |

**Translator home wiring**

| Element | Behaviour and data source |
| --- | --- |
| Phrase catalogue | `GET /api/public/vocabulary` (verified phrases only, no auth). Built-in quick/hero phrases are used if the API is unreachable and an offline notice is shown. Quick Talk uses `quick_talk_rank` 1–6; the dictionary lists every loaded phrase. |
| Hero card | Defaults to `GREET_05` (“Aap se mil kar bohot khushi hui!”) or the top-ranked phrase when offline. Any tile, dictionary row, chat chip or story button updates the card. |
| Play / Speak Aloud | `POST /api/public/tts` returns an MP3 spoken by Microsoft Edge's neural Pakistani Urdu voices (`ur-PK-UzmaNeural` for Women's, `ur-PK-AsadNeural` for Men's; rate follows Slow Motion). Audio is cached in memory and as object URLs, so repeat playback is instant and pronunciation is native rather than browser-dependent. If the backend/service is offline, `src/lib/speech.js` falls back to `window.speechSynthesis` (installed `ur` voice, else Roman/English text with an available voice). A browser utterance that starts and ends in under 120 ms is treated as a silent failure instead of “finished”. |
| Camera panel | Bundled `public/psl-demo.png` still (labelled DEMO PREVIEW). Upload Video accepts `video/*` up to 200 MB and previews it from a local object URL only. Mirror, Lighting and Slow Motion transform the preview. |
| Copy / Save | Clipboard API (with a manual-copy fallback message) and a downloadable `psl2speech-<code>.txt`. |
| Dialogs | Native `<dialog>` via `showModal()`; closes on ×, Escape/Cancel or backdrop click; focus moves to search or the chat log. |
| Two-Way Chat | Signer quick chips append signer bubbles; listener text is matched against phrase labels and answered with a “suggested sign reply” bubble. |
| Cultural Stories | Three bilingual folk/cultural stories with “Say this phrase” buttons. |
| EN / اردو | Toggles all home copy; Urdu strings render right-to-left with the Nastaliq font. |
| Demo recording | Signed-in users with `session:start` (signer, collector, developer) send chosen phrases to `POST /live-sessions` (`model_version: "translator-home-demo"`, threshold 0.7) and `POST /live-sessions/{id}/events` (`outcome: "accepted"`, confidence 0.95, `timings: { home_selection: ms }`). A `409` (already running) is handled by reusing the caller's running session. Leaving the page or signing out stops the session (a `keepalive` request on `pagehide`). The footer `.fh-conn` bar reports guest / saving / connected / error state. |

To add or edit phrases on the translator home, sign in as a Collector, add or correct the entry in
**Vocabulary**, then verify it as a PSL Expert — only verified rows are published by
`/api/public/vocabulary`. Set `quick_talk_rank` 1–6 to pin an entry to the Quick Talk strip.

---

## Backend guide

- Entry point: `app/main.py` → `create_app()` builds middleware (Security headers → body limit →
  default rate limit → TrustedHost → CORS; last added runs first) and mounts routers under `/api`
  (`auth`, `users`, `audit`, `vocabulary`, `dataset`, `live`, `inference`, `meta`, and the public
  `public`).
- Startup (`lifespan`): validates production configuration, applies lightweight additive SQLite
  column migrations (`database.apply_lightweight_migrations`), creates tables, backfills demo
  phrase labels/ranks when `SEED_DEMO_DATA=true`, and seeds demo data if the user table is empty.
- **Public translator content** (`routers/public.py`): `GET /api/public/vocabulary` needs no
  authentication and returns only expert-verified entries with a minimal field set (`id`,
  `sentence_code`, `glosses`, `urdu_text`, `roman_text`, `english_text`, `quick_talk_rank`,
  `domain`). Drafts, review metadata, author ids and every other table stay behind authentication;
  the default per-IP rate limit still applies. `POST /api/public/tts` (`services/tts.py`) turns Urdu
  text into an MP3 with Microsoft Edge's neural `ur-PK` voices (`ur-PK-UzmaNeural` /
  `ur-PK-AsadNeural`), validates and caches the text, applies its own per-IP bucket, and returns a
  clean `503` when the online provider is unavailable so the browser can use local voices instead.
- **Models** (`app/models.py`): `User`, `RefreshToken`, `RecoveryCode`, `AuditLog`, `VocabularyEntry`,
  `ConsentRecord`, `DatasetSample`, `LiveSession`, `RecognitionEvent`. Audit rows are protected by
  `BEFORE UPDATE` / `BEFORE DELETE` triggers that `RAISE(ABORT, ...)`.
- **Inference engine** (`app/services/psl_engine.py` + `routers/inference.py`): the backend talks to
  the PSL prototype's KRR service over HTTP (`PSL_ENGINE_URL`, default `http://127.0.0.1:8100`,
  optional `PSL_ENGINE_API_KEY` sent as `X-API-Key`, timeout `PSL_ENGINE_TIMEOUT`). It never imports
  PyTorch/MediaPipe/OpenCV. `GET /api/inference/status` and `/vocabulary` power the Live page panel,
  `/interpret` and `/sentence` expose the KRR sentence builder, and
  `POST /api/live-sessions/{id}/recognize` calls `/sentence`, applies the session threshold (FR-08),
  stores the event/utterance/timings and audits `recognition.event.created` with `engine: "psl-krr"`.
  Engine failures are reported as a clean `503` (or `"available": false` in the status snapshot), not
  a stack trace. The router requires a signed-in access token even though the local engine bind is
  loopback-only. The engine's vocabulary lives in
  `psl_prototype_final\psl_prototype\config.py` (`WORDS`, 25 signs with Urdu labels and domains).
- **Dependencies** (`app/security/deps.py`): `get_current_user` decodes the bearer token, loads the
  user, rejects inactive accounts, checks the `pwd` microsecond stamp, and re-checks the current role
  from the database on every request (so role changes take effect immediately);
  `require_permission(...)` enforces RBAC and writes an `rbac.denied` audit entry on failure.
- **Rate limiter** (`app/security/rate_limit.py`): in-process sliding window keyed by IP and/or
  account — adequate for a single-process demo; use Redis in a multi-worker deployment.
- **Audit** (`app/security/audit.py`): `record_audit(db, action, outcome, request, actor, ...)`
  stores actor email snapshot, IP (honouring `X-Forwarded-For` only when `TRUST_PROXY=true`), user
  agent and a JSON detail payload.

See [`docs/API.md`](docs/API.md) for every endpoint, payload and error code convention.

---

## Tests

The backend ships with **38 pytest tests** covering authentication, lockout, RBAC, 2FA, security
headers, consent/dataset gating, live session FR-08 behaviour, audit immutability, the public
translator vocabulary endpoint and the inference-engine integration (`test_inference.py`: status /
vocabulary, `/interpret` / `/sentence`, auth requirement, offline handling, FR-08 recognition with
stored utterance, running-session and outage checks).

```powershell
cd PSL2Speech_Web\backend
.\.venv\Scripts\python.exe -m pytest tests -q
```

Expected result: `38 passed`.

The suite uses a separate SQLite file (`tests/test_psl2s.db`), sets `ENV=test`, disables secure
cookies and raises rate limits in `tests/conftest.py`.

Frontend verification:

```powershell
cd PSL2Speech_Web\frontend
npm run build
```

Expected: `vite build` succeeds with no errors or CSS warnings (output in `dist/`).

The public home can also be checked without signing in: open `/` with the backend running and confirm
the Sign Dictionary lists the verified seed phrases (18 in the default seed) and the footer bar says
you are browsing as a guest.

---

## Configuration reference

Backend settings live in `backend/.env` (see `backend/.env.example` for the annotated list).
Key variables:

| Variable | Default | Notes |
| --- | --- | --- |
| `ENV` | `development` | `production` activates fail-closed secret checks |
| `SECRET_KEY`, `JWT_SECRET` | dev placeholders | Must be long, random and different; production refuses `change-me` |
| `DATABASE_URL` | `sqlite:///./psl2speech.db` | Any SQLAlchemy URL |
| `ACCESS_TOKEN_MINUTES` / `REFRESH_TOKEN_DAYS` / `MFA_TOKEN_MINUTES` | 15 / 7 / 5 | Token lifetimes |
| `COOKIE_SECURE` | `false` | Must be `true` in production |
| `COOKIE_SAMESITE` | `lax` | `lax`, `strict` or `none` |
| `ALLOWED_ORIGINS` / `ALLOWED_HOSTS` | localhost dev values | Comma-separated lists |
| `LOCKOUT_THRESHOLD` / `LOCKOUT_MINUTES` | 5 / 15 | Failed logins before temporary lock |
| `RATE_LIMIT_LOGIN` / `_REGISTER` / `_MFA` / `_TTS` / `_DEFAULT` / `_REALTIME` / `_WINDOW` | 10 / 5 / 10 / 60 / 300 / 3600 / 300 | Sliding-window limits (`_REALTIME` covers live camera frame streaming) |
| `SEED_DEMO_DATA` | `true` | Set `false` in production; seeding only fills an empty `users` table and never overwrites existing accounts |
| `TOTP_ENCRYPTION_KEY` | empty | Dedicated key for encrypting TOTP secrets (derived from `SECRET_KEY` when empty) |
| `PSL_ENGINE_ENABLED` | `true` | Set `false` to disable engine calls; the Live page shows the engine as disabled |
| `PSL_ENGINE_URL` | `http://127.0.0.1:8100` | URL of the PSL prototype KRR service; never expose it publicly |
| `PSL_ENGINE_API_KEY` | empty | Optional shared secret sent as `X-API-Key`; if set, run the engine with the same `PSL_API_KEY` |
| `PSL_ENGINE_TIMEOUT` | `10` | Seconds before an engine call is reported as timed out (`503`) |
| `PSL_TTS_ENABLED` | `true` | Enables neural Urdu speech (`POST /api/public/tts`). Set `false` to keep all text on-device; the frontend then uses browser voices |
| `PSL_TTS_TIMEOUT` | `15` | Seconds before an online speech request is abandoned and the browser fallback is used |
| `TRUST_PROXY` | `false` | Only enable behind a trusted reverse proxy |
| `DOCS_ENABLED` | `true` | Serves `/api/docs` and `/api/openapi.json` |
| `FRONTEND_DIST` | empty | Built SPA directory served by FastAPI at `/` (auto-detects `../frontend/dist`; set to `/app/frontend/dist` in the Docker image) |
| `RENDER_EXTERNAL_HOSTNAME` | empty (set by Render) | Automatically added to the `TrustedHost` allowlist |
| `VERCEL` | empty (set by Vercel) | Enables `*.vercel.app` in `TrustedHost` and defaults SQLite to `sqlite:////tmp/psl2speech.db` |

Frontend settings live in `frontend/.env`: `VITE_API_URL` (empty = use same-origin `/api`).

---

## Deploying the full app online (single origin, no credit card)

The GitHub Pages workflow in `.github/workflows/deploy.yml` publishes only static files, so it
cannot run FastAPI — login, live sessions and the neural Urdu voice need the backend on a public
HTTPS URL. All deployment options below serve the built frontend **and** `/api` from one FastAPI
origin, so cookies, CSRF and speech stay same-origin (no CORS/cross-site cookie setup).

### Option A — Vercel (free Hobby plan, no card)

Vercel runs the FastAPI app as a Python function (`main.py` + `requirements.txt` + `.python-version`
= Python 3.13) and builds the frontend with `vercel.json`'s build command.

1. Push this repository to GitHub (`main`).
2. Go to <https://vercel.com/new>, sign in with GitHub (Hobby plan) and **Import** the repository.
   Keep Root Directory `./`; Vercel auto-detects FastAPI from `requirements.txt`.
3. Click **Deploy**. `vercel.json` runs `npm ci && npm run build` in `frontend/`, and FastAPI serves
   `frontend/dist` at `/`, hashed assets at `/assets`, and the API at `/api/*`. `.vercelignore`
   keeps local `.env` files, the SQLite database, tests and virtualenvs out of the upload.
4. Open `https://<project>.vercel.app` — **Play / Speak Aloud** calls `/api/public/tts` on the same
   origin, so the neural voice works. `VERCEL=1` automatically whitelists `*.vercel.app` hosts and
   points SQLite at the writable `/tmp/psl2speech.db`.

No account yet? From the project root, while signed out, `npx vercel@latest deploy --temporary`
deploys the project immediately and prints a live URL plus a private claim link. Open the claim
link (keep it private) and sign in with GitHub to keep the project permanently on the free Hobby
plan.

Recommended Vercel **Settings → Environment Variables** (Production), then **Redeploy**:

| Variable | Value |
| --- | --- |
| `ENV` | `production` |
| `SECRET_KEY`, `JWT_SECRET` | two different random strings of 32+ chars (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `true` |
| `SEED_DEMO_DATA` | `true` (demo accounts) |
| `PSL_TTS_ENABLED` | `true` |
| `PSL_ENGINE_ENABLED` | `false` (local engine is not on Vercel) |
| `DATABASE_URL` | left unset or provided by Neon; falls back to `sqlite:////tmp/psl2speech.db` on Vercel |

Without these variables the app still runs in development mode with the seeded demo accounts.

**Persistent accounts (Neon Postgres, free, no card):** serverless `/tmp` SQLite is recreated on every
cold start and is not shared between function instances, so sign-up on one request can be followed by
sign-in on another instance that has no such user. From the Vercel Marketplace, accept Neon's terms
and provision the free database while linked to the project (`DATABASE_URL` must not already be set
manually):

```bash
vercel integration accept-terms neon --yes
vercel install neon --name psl2speech-db --no-claim
vercel deploy --prod
```

The integration sets the pooled `DATABASE_URL`. The app connects with `psycopg` 3 (already listed in
both `requirements.txt` files), creates its tables and seeds on first boot. You can also do the same
from **Vercel Dashboard → Storage / Integrations → Neon → Connect to Project**.

**Serverless storage caveat:** without a Postgres `DATABASE_URL`, Vercel's `/tmp/psl2speech.db` is
recreated and seeded on each cold start, and registered accounts/sessions do not persist across
function instances. The translator home and neural voice still work every time; for durable accounts
use the Neon option above (or another hosted Postgres `DATABASE_URL`).

### Option B — Render Blueprint (Docker, card required by Render)

- **Docker image** (`Dockerfile`, `.dockerignore`): builds `frontend/` with Node 22 into
  `/app/frontend/dist`, installs `backend/requirements.txt` on Python 3.13, and starts Uvicorn on
  `$PORT`. FastAPI serves the SPA at `/`, hashed assets at `/assets`, and `/api/*` unchanged.
- **Render Blueprint** (`render.yaml`): a Docker web service named `psl2speech` with `ENV=production`,
  generated `SECRET_KEY`/`JWT_SECRET`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`,
  `PSL_TTS_ENABLED=true`, `PSL_ENGINE_ENABLED=false` and `SEED_DEMO_DATA=true`.

Steps: push to GitHub, then Render **New + → Blueprint → select the repository → Apply**. Render
builds the Dockerfile and exposes `https://<service>.onrender.com` (the hostname from
`RENDER_EXTERNAL_HOSTNAME` is trusted automatically). Health check: `/api/health`.

Storage notes: the free Render plan is also ephemeral; for durable accounts attach a persistent disk
(the commented `disk:` block in `render.yaml`) and set `DATABASE_URL=sqlite:////var/data/psl2speech.db`.
The KRR engine is not in the image; deploy `psl_prototype_final/psl_prototype` separately and set
`PSL_ENGINE_URL` / `PSL_ENGINE_API_KEY` and `PSL_ENGINE_ENABLED=true` if you need sentence building online.

### Test single-origin mode locally

```powershell
cd PSL2Speech_Web\frontend; npm.cmd run build
cd ..\backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
# open http://127.0.0.1:8000/ (FastAPI serves the built frontend + API)
```

The old GitHub Pages URL remains a static-only preview. Share the Vercel URL (or point Pages at it)
so the voice and login work for visitors.

---

## Production checklist

- [ ] Set `ENV=production`, `COOKIE_SECURE=true`, and long random `SECRET_KEY` / `JWT_SECRET`
      (and optionally `TOTP_ENCRYPTION_KEY`). The app will not start with development defaults.
- [ ] Serve over HTTPS (TLS termination at a reverse proxy). HSTS is emitted when secure cookies
      are on or the request is HTTPS.
- [ ] Set `SEED_DEMO_DATA=false`, remove the default demo accounts, and create the first developer
      deliberately.
- [ ] Replace the in-memory rate limiter with a shared store (Redis) when running multiple workers.
- [ ] Move from SQLite to a server database if concurrent writers are expected; keep the audit
      triggers.
- [ ] Restrict `ALLOWED_ORIGINS` and `ALLOWED_HOSTS` to real hostnames; disable `/api/docs` if not
      wanted. (On Render, `RENDER_EXTERNAL_HOSTNAME` is trusted automatically; same-origin serving
      needs no CORS origin entry.)
- [ ] Add email verification / password reset delivery (`REQUIRE_EMAIL_VERIFICATION` is reserved;
      no mail transport is wired in this demo).
- [ ] Keep the KRR engine bound to loopback (`127.0.0.1:8100`) or an internal network, set a
      strong shared `PSL_API_KEY`/`PSL_ENGINE_API_KEY`, and place the trained model and reference
      clips behind the same access controls as the backend.
- [ ] Configure log shipping/alerting on audit actions such as `auth.login.locked`,
      `auth.refresh.reuse_detected`, `rbac.denied`.

---

## Security documentation

- [`docs/SECURITY.md`](docs/SECURITY.md) — assets, STRIDE threat model, control matrix mapped to the
  SRS security requirements, JWT/cookie design, 2FA flow, RBAC matrix, audit event catalogue, and
  limitations.
- [`docs/API.md`](docs/API.md) — endpoint reference with auth requirements, request/response shapes
  and common error semantics.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `npm` is not recognised | Install Node.js 20+ and reopen the terminal, or call `npm.cmd` with its full path, or use `run_frontend.cmd` |
| `run_backend.ps1` / `run_engine.ps1` cannot be loaded because scripts are disabled | Use `run_backend.cmd`, `run_engine.cmd`, `run_frontend.cmd` or `start_all.cmd`; they invoke PowerShell with `-ExecutionPolicy Bypass` |
| `http://127.0.0.1:5173` does not open | Vite listens on `localhost` (IPv6 `::1`) in this setup; open <http://localhost:5173/> |
| Frontend shows "Cannot reach the API" | Start the backend first on port 8000; check `http://127.0.0.1:8000/api/health` (`"database":"ok"`) |
| Live page says the inference engine is Offline | Start it with `run_engine.cmd` (or `start_all.cmd`) and check <http://127.0.0.1:8100/health>; confirm `PSL_ENGINE_URL` and the optional `PSL_ENGINE_API_KEY` match the engine's `PSL_API_KEY`. The rest of the site keeps working without it |
| Inference calls return 503 | The engine process is stopped, timed out, or SWI-Prolog (`swipl`) is not on PATH. Restart `run_engine.cmd` and check `/health` |
| A new account disappears after restart | The backend was probably started from a different working directory, creating a second `psl2speech.db`. Start it with `run_backend.cmd` from `PSL2Speech_Web\`; the database is always `backend\psl2speech.db` |
| Registration returns 422 | Check the password checklist: 12+ characters with upper/lower/digit/symbol, no email/name parts, no three repeated characters; privileged roles cannot be self-selected |
| Login fails with 429 | Rate limit hit; wait for the window (`RATE_LIMIT_WINDOW`, default 5 min) or raise limits in `.env` for local testing |
| Login fails with "temporarily locked" | 5 failed attempts; wait `LOCKOUT_MINUTES` or delete `psl2speech.db` to reset |
| 2FA codes are rejected right after enabling | The same TOTP code cannot be reused within its window — wait for the next 30 s code |
| Urdu pronunciation sounds like an English speaker | The browser fallback voice is being used because the backend neural speech service is unreachable. Check `PSL_TTS_ENABLED=true` and internet access, and that `GET /api/health` reports `"tts":{"enabled":true}`; then reload. The primary path uses `POST /api/public/tts` (`ur-PK-UzmaNeural` / `ur-PK-AsadNeural`). To improve the browser fallback too, install an Urdu voice: **Windows Settings → Time & language → Language & region → Add a language → Urdu (Pakistan) → Language options → Speech**, then reopen the browser |
| Voice works on localhost but not on GitHub Pages | Pages hosts only the static frontend and returns `405` for `POST /api/public/tts`. Deploy the backend (see **Deploying the full app online**) and use the Render URL, or run the built frontend from FastAPI (`http://127.0.0.1:8000/`) |
| Home Quick Talk does not show a phrase you added | The home only loads **verified** entries from `/api/public/vocabulary` — verify the entry as a PSL Expert and reload |
| Home shows “offline phrases” notice | The backend was unreachable when the page loaded; built-in fallback phrases are used. Start the backend and reload |
| Home footer says “Your role reviews sessions in the workspace.” | Listeners and experts have read-only roles; only signers, collectors and developers (`session:start`) record demo phrases. Browse the home normally |
| Logout/refresh returns 403 in the console as a guest | Expected: the SPA probes `/api/auth/refresh` at boot and there is no refresh cookie yet |
| Camera preview doesn't start | Browsers only allow `getUserMedia` on `localhost`/HTTPS and after permission; the simulator works without it |
| Seeded demo accounts missing | Delete `backend\psl2speech.db` and restart the backend (or set `SEED_DEMO_DATA=true`) |
| Changed `SECRET_KEY` and 2FA codes stopped working | TOTP secrets are encrypted with a key derived from `SECRET_KEY`/`TOTP_ENCRYPTION_KEY`; disable & re-enrol 2FA or reset the database |
