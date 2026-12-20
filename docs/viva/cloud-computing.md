# Cloud Computing — Viva Preparation Notes (PSL2Speech on Vercel + Neon)

> Focus: map NIST cloud concepts to your deployed app, explain the **serverless persistence bug and fix**, and be ready for architecture, trade-off and security questions.

---

## 1. Project in one minute

PSL2Speech is deployed publicly at **https://psl2speech.vercel.app** with **zero cost and no credit card**:

- **Compute:** One **Vercel Serverless Function** (Python runtime) runs FastAPI from root `main.py`. Vercel's build step builds the React SPA with `npm ci && npm run build`; the same FastAPI function serves both `/api/*` and the built SPA, so browser, cookies, CSRF and neural TTS share **one HTTPS origin**.
- **Database:** **Neon Postgres** provisioned from the **Vercel Marketplace** on the free plan (no card), connected to the project; the integration injects a pooled `DATABASE_URL` (and `DATABASE_URL_UNPOOLED`). SQLAlchemy creates tables + seeds on cold start; `psycopg[binary]` is the driver.
- **Neural Urdu TTS:** server-side `edge-tts` calls Microsoft neural voices (`ur-PK-UzmaNeural` female, `ur-PK-AsadNeural` male) through `/api/public/tts`; browser `speechSynthesis` is only fallback.
- **Configuration:** secrets/settings in Vercel encrypted environment variables; `.env.local` is gitignored for local CLI pulls.

**Viva-ready story:** *"Serverless compute is stateless and its local `/tmp` filesystem is ephemeral, so a SQLite file there is recreated per function instance. Sign-up hits instance A, sign-in hits instance B with an empty DB → 401 loop. Moving to managed Neon Postgres gave persistent shared state; the RDBMS is decoupled from ephemeral compute."*

---

## 2. Cloud computing fundamentals (NIST definition)

**Cloud computing:** on-demand network access to a shared pool of configurable computing resources (networks, servers, storage, applications, services) that can be rapidly provisioned and released with minimal management effort or service-provider interaction.

### 2.1 Five essential characteristics

| Characteristic | Meaning | In PSL2Speech |
| --- | --- | --- |
| **On-demand self-service** | Provision resources without human interaction with provider | Neon DB provisioned through Vercel Marketplace/CLI in minutes; deploys via CLI/auto |
| **Broad network access** | Available over network via standard clients | Public HTTPS site accessible from browsers/mobile |
| **Resource pooling** | Provider's resources pooled to serve multiple tenants | Vercel and Neon are multi-tenant; function instances shared across projects/users |
| **Rapid elasticity** | Scale out/in quickly | Serverless functions scale automatically with request volume; Neon autoscaling compute |
| **Measured service** | Resource usage metered/controlled/optimised | Vercel/Neon dashboards show invocations, bandwidth, storage, compute; free-tier limits |

### 2.2 Service models (know the difference)

| Model | What provider manages | What you manage | Example in project |
| --- | --- | --- | --- |
| **IaaS** | Physical/virtual infrastructure, network, storage | OS, runtime, app, data | AWS EC2 / raw VM (not used) |
| **PaaS** | Infrastructure + OS + runtime + scaling | Application code, config | Vercel hosting/Serverless platform; Neon managed DB (DBaaS) |
| **SaaS** | Entire application | Just usage/config | Gmail, GitHub (tools used); not the deployed app's model |
| **FaaS / Serverless** | Event-driven function execution + scaling | Individual function code/events | Vercel Python function `main.py` hosting FastAPI |
| **DBaaS / managed database** | DB engine, backups, scaling, availability | Schema, queries, connection config | Neon Postgres |

**Layers of management in our stack:** Vercel manages servers/OS/edge/build/runtime; Neon manages Postgres server/storage/backups; we manage `main.py`/FastAPI, React code, schema design, env config, secrets and data.

### 2.3 Deployment models

- **Public cloud:** Vercel/Neon multi-tenant public cloud (our case). **Private:** single organisation. **Hybrid:** mix of on-prem/private + public. **Community:** shared by organisations with common requirements.
- Our **local dev setup** (localhost FastAPI + SQLite + SWI-Prolog KRR engine + Vite) is effectively private/on-prem; production is public cloud.

---

## 3. Architecture diagram

```
                    Internet / Browser (HTTPS)
                              │
                    ┌─────────▼──────────┐
                    │   Vercel Platform  │  build: npm ci && npm run build
                    │  (edge/network/TLS)│  route /api/* + static SPA
                    └─────────┬──────────┘
                              │ invokes
             ┌────────────────▼────────────────┐
             │  Vercel Serverless Function     │
             │  Python 3.13 runtime            │
             │  root main.py → FastAPI app     │
             │  backend/app (routers, security)│
             └───────┬─────────────────┬───────┘
                     │ SQLAlchemy +    │ HTTPS (server-side)
                     │ psycopg 3       ▼
                     │ psycopg[binary] edge-tts neural TTS (Microsoft endpoint)
      ┌──────────────▼───────────────┐   returns audio/mpeg to browser
      │  Neon Postgres (managed)     │   voices: ur-PK-UzmaNeural / AsadNeural
      │  pooled DATABASE_URL         │
      │  tables: users, tokens, audit│
      │  vocabulary, dataset, live…  │
      └──────────────────────────────┘

Local dev only:
  Vite :5173 → proxy /api → FastAPI :8000 → SQLite backend/psl2speech.db
                                       └→ KRR engine :8100 (SWI-Prolog)
```

**Why single-origin (FastAPI serves SPA + API)?** Cookies (HttpOnly refresh, CSRF), `SameSite` protections and relative `/api` calls work without cross-site CORS/cookie problems; simpler deployment and security configuration.

---

## 4. Mapping cloud characteristics & benefits

| Cloud benefit | How project uses it |
| --- | --- |
| **Cost efficiency / pay-as-you-go (free tier)** | No credit card; Vercel Hobby free + Neon Free (`free_v3`) fit student project |
| **Scalability / elasticity** | Serverless functions scale automatically; Neon scales/autoscales; no server capacity planning |
| **Global reach / availability** | Vercel global anycast network/CDN and managed TLS give HTTPS worldwide |
| **Reduced operational overhead** | No OS patching, no server maintenance; provider manages runtime and DB backups |
| **Speed of delivery** | `vercel deploy --prod` builds and deploys in under a minute; rollback/immutable deployments |
| **High availability / durability (managed DB)** | Neon managed replicas/backups/branching; Vercel multi-region edge |
| **DevOps automation** | `vercel.json` build command, dependency installation, env vars; future GitHub integration for CI/CD |
| **Security** | Automatic TLS/HSTS, encrypted env vars, isolated serverless execution, managed DB with SSL (`sslmode=require`, `channel_binding=require`) |

### Cloud challenges / limitations visible in project

- **Ephemeral storage & statelessness:** local filesystem is per-instance, not shared/persistent (the sign-in bug). Fix: external managed DB (Neon). Also means uploaded files/local caches don't persist unless using object storage (e.g. Vercel Blob/S3).
- **Cold starts:** first invocation/new instance after idle starts Python function → latency. (Warm instances reuse imports.)
- **Execution limits:** serverless functions have max duration and payload limits (configured `maxDuration: 60` s, 2 MiB app body limit); long-running ML training or streaming server processes don't fit FaaS well.
- **Multiple instances & in-memory state:** rate limiter in memory is per-instance; sessions must be in shared DB (they are); dedicated remote services (Redis) needed for global rate limits.
- **Vendor lock-in:** Vercel runtime `main.py`/`vercel.json` conventions and Vercel Marketplace integration; mitigated by Dockerfile + standard FastAPI (portable to Render/other containers) and standard PostgreSQL URL.
- **Free-tier limits & reliability:** cold starts, quotas, possible sleeping/scale-to-zero, no SLA on free plans. For production, upgrade plan or alternative host.
- **Network latency to DB:** function region vs Neon region (Neon in `us-east-1`); pooled connections reduce handshake/TLS overhead; `prepare_threshold=None` avoids prepared-statement issues with transaction-mode pooler.
- **Connection exhaustion:** serverless burst creates many function instances; each DB connection is costly. Use Neon pooled endpoint (`-pooler` hostname / PgBouncer) + SQLAlchemy pool settings (`pool_pre_ping=True`) and keep transactions short.
- **Vendor-managed security / shared responsibility:** cloud provider secures physical infrastructure; we remain responsible for app code, secrets, access control, dependency patching, DB permissions.
- **Observability:** need health endpoints/logs/metrics; free tiers have limited log retention. `/api/health` reports environment, database OK, TTS enabled, engine disabled.

---

## 5. The real incident: why sign-up worked but sign-in didn't

### 5.1 Symptom

User reported: *"the website is performing sign-up but not sign-in."* Live testing showed `POST /api/auth/login` returned `200` with access token and toast "Signed in securely", but subsequent `/api/auth/me` calls returned `401`, `/api/auth/refresh` returned `401`, and the app redirected back to `/login`.

### 5.2 Root cause (serverless architecture)

1. Initial deployment used SQLite at `sqlite:////tmp/psl2speech.db` (default on Vercel because no persistent disk exists).
2. Vercel runs the FastAPI app as **stateless serverless function instances**, possibly in parallel/multiple cold starts, each with its own isolated ephemeral `/tmp`.
3. Sign-up/registration request landed on instance A → user written to A's `/tmp` SQLite and response `201`.
4. Login or follow-up request landed on instance B (or a fresh cold start) → it created/seeded a **new** SQLite DB in B's `/tmp` without that user, or a new login session was written to one instance while `/api/auth/refresh` read another instance's DB → `401`.
5. Result: account appears to exist during one request, then "disappears"; login doesn't stick.

**Key viva line:** *"The bug wasn't in authentication logic; it was a stateful-data-on-ephemeral-compute architecture mismatch. Serverless compute is stateless — persistent data must live in an external durable service."*

### 5.3 Fix implemented

1. **Provision managed Postgres:** accepted Neon Marketplace terms for the team and ran `vercel integration accept-terms neon --yes`, then `vercel install neon --name psl2speech-db --no-claim`, which created the free Neon database (`psl2speech-db`) and connected it to the project, injecting environment variables (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED`, etc.).
2. **Removed manual `DATABASE_URL`** (`vercel env rm DATABASE_URL ...`) so the integration's value took effect instead of the old `/tmp` SQLite URL.
3. **Driver support:** added `psycopg[binary]==3.3.10` to root and backend `requirements.txt`; normalised `postgres://` / `postgresql://` URLs to `postgresql+psycopg://` for SQLAlchemy with psycopg 3.
4. **Pooler compatibility:** set `connect_args["prepare_threshold"] = None` for Postgres to work with Neon/PgBouncer transaction-mode pooler (psycopg automatic prepared statements can conflict with transaction pooling). `pool_pre_ping=True` handles stale connections. SQLite-specific `PRAGMA foreign_keys=ON` event listener only registered for SQLite; lightweight migrations guarded for SQLite.
5. **Redeploy production:** build and deploy via `vercel deploy --prod --yes`; first boot created all tables in Neon and seeded demo data.
6. **Verification:** live Python HTTP checks: `/api/health` database OK; register → login → 8 repeated `/api/auth/me` → refresh (token rotated) → `/api/auth/me` → logout all `200`; browser login reaches `/dashboard` and stays signed in after full reload (refresh `200`). Neon pooling host observed: `ep-...-pooler.c-18.us-east-1.aws.neon.tech`, `sslmode=require`, `channel_binding=require`.

**Migration/ops note:** old accounts created under ephemeral SQLite did not exist in Postgres; users must register once again after the fix. On first boot, SQLAlchemy `Base.metadata.create_all` + seed created the schema; existing production DB must not be deleted; use Neon branches/backups for recovery.

---

## 6. Deployment & operations in detail

### 6.1 Build and deploy pipeline

- `vercel.json`:
  - `"buildCommand": "npm --prefix frontend ci --no-audit --no-fund && npm --prefix frontend run build"`
  - `"functions": { "main.py": { "maxDuration": 60, "excludeFiles": "{frontend/node_modules/**,backend/tests/**,docs/**,.github/**,**/__pycache__/**,**/*.pyc}" } }`
- `main.py` (root): adds `backend` to `sys.path` and imports `app.main:app` (ASGI app expected by Vercel Python runtime).
- `.python-version` pins Python 3.13.
- Requirements: root `requirements.txt` installed by Vercel for the function (psycopg added here and in backend requirements).
- Deploy command: `vercel deploy --prod --yes`; production alias `https://psl2speech.vercel.app`.
- **CI/CD:** current pushes to GitHub do not auto-deploy (GitHub repo connection failed; manual CLI deploy used). Improvement: connect Git repo in Vercel for automatic preview/production deployments on push (per-branch preview deployments = continuous delivery); add tests as CI gate.
- **Rollback:** Vercel keeps immutable deployments; promote previous deployment/alias for rollback. Neon supports point-in-time recovery/branching for DB rollback.

### 6.2 Environments & configuration management

- **Local dev:** `.env` / `.env.local`, SQLite `backend/psl2speech.db`, engine on `127.0.0.1:8100`, Vite proxy `/api` to backend. `.env.local` gitignored; never commit secrets.
- **Production Vercel env vars:**
  - `ENV=production`
  - generated `SECRET_KEY`, `JWT_SECRET` (hidden/sensitive)
  - `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`, `TRUST_PROXY=true`
  - `SEED_DEMO_DATA=true` (demo accounts for evaluation — remove/disable for real launch)
  - `PSL_TTS_ENABLED=true`, `PSL_ENGINE_ENABLED=false`
  - `DATABASE_URL` provided by Neon integration (pooled)
- **Config-as-environment (12-factor):** no secrets in code; same artifact promoted across envs.
- **Caveat learned:** `ALLOWED_ORIGINS` must not be a plain string on Vercel — pydantic-settings JSON-decodes complex list fields before validators; setting a plain URL/JSON-quoted value caused startup failure `FUNCTION_INVOCATION_FAILED`. Removed because production is same-origin and needs no CORS override. Lesson: typed config parsing + environment-specific config validation; fail closed.

### 6.3 Health, monitoring, observability

- `GET /api/health` (public): returns status, service, `environment`, `database: ok` (runs a DB connectivity check), inference engine status/URL, TTS provider/voices. Used as synthetic health check / smoke test.
- Request logging (`psl2speech` logger) + `X-Request-ID`; Vercel function logs for debugging runtime errors; audit log in database for security events.
- Future improvements: uptime monitor/external synthetic checks, metrics/alerting, log drains, error tracking (e.g. Sentry), cost alerts.

### 6.4 Scalability, availability, performance

- **Stateless app tier** → horizontal scaling automatic on Vercel.
- **Stateful data tier** → Neon managed Postgres with connection pooling and storage separated from compute.
- **Connection pooling:** PgBouncer transaction pooling in front of Postgres; app uses pooled URL; sets `prepare_threshold=None`; short transactions. Protects Postgres from connection storm from bursty serverless instances.
- **Performance:** SPA assets bundled/cached; TTS calls remote neural service (~seconds per clip); adding response caching (e.g. CDN/runtime cache) for static audio/phrases is possible but privacy-sensitive responses stay `no-store`. Neon scale-to-zero/autosuspend causes cold start on first query; consider keeping DB warm or accept latency for free tier.
- **Availability trade-off:** free tier has no strong SLA; managed services provide redundancy, but application is single-region (Neon `us-east-1`). For higher resilience: multi-region DB/read replicas, failover, backups/PITR, status monitoring.

### 6.5 Security in cloud (shared responsibility)

- **Provider's job:** physical security, hypervisor, network, managed DB engine patching, Vercel edge/TLS termination, environment secret encryption at rest.
- **Our job:** secure code, dependency versions, auth/RBAC app logic, correct env config, least-privilege DB credentials (Neon role), not logging secrets, secure cookies/HSTS/CSP, keeping `.env.local` and Neon password private.
- **Secrets:** Vercel encrypted env vars; CLI env pull writes `[SENSITIVE]` placeholder for secret values; temp env dumps deleted after inspection. `.gitignore` excludes `.env`, `.env.local`, `.vercel/`.
- **Network:** HTTPS enforced; Neon requires SSL (`sslmode=require`) and channel binding; function-to-DB connection over TLS; KRR engine disabled in cloud so no open local engine port exposure.
- **Cloud-specific threats:** misconfigured public buckets/DBs (Neon credentials secret, DB not publicly exposed without password/TLS); exposed env vars; noisy neighbour/cold start; DDoS (Vercel edge protection is a platform advantage; app also has rate limits); supply-chain attack on dependencies (pin versions, audit); insecure CI/CD token.
- **Multi-tenancy:** all projects share Vercel/Neon infrastructure; isolation relies on provider; our app-level RBAC isolates users' data within our DB.

---

## 7. Alternatives considered and trade-offs (great viva discussion)

| Option | Pros | Cons / why not chosen |
| --- | --- | --- |
| **Vercel serverless + `/tmp` SQLite** (initial) | Simple, free, zero DB setup | Ephemeral per-instance `/tmp` → accounts/sessions lost; not shared across instances (the bug) |
| **Vercel serverless + Neon Postgres** (chosen) | Free no-card, persistent shared DB, managed backups/SSL/pooling, minimal code change, same Vercel deployment | Requires network DB dependency; cold start; vendor integration; free-tier quotas; external latency |
| **Render free Docker web service + SQLite** | Single process, easy persistence if disk attached, app already has Dockerfile/render.yaml | Render free filesystem also ephemeral; persistent disk requires paid plan with card; free instances spin down |
| **Render/Fly/Railway paid or free VM** | Long-lived process; can run SWI-Prolog KRR engine + SQLite on persistent volume | Free plans restricted/card needed; more ops (OS patching, TLS, backups) |
| **Containers on cloud (ECS/Cloud Run/AKS)** | Full control, can bundle KRR engine and DB sidecars | Complexity, cost, no-card constraint, ops overhead for one-semester project |
| **Firebase/Supabase free** | Managed BaaS with auth/DB | Migration effort, different stack, still would need refactor; Neon via Vercel Marketplace was native and free/no-card |
| **Static frontend host + separate backend host** | Independent scaling | Cross-origin cookies/CSRF/CORS complexity; single function serving SPA+API avoided this |
| **Serverless + Turso (serverless SQLite)** | Distributed SQLite, SQLite-compatible | Not chosen; Postgres integration provisioned first, stronger ecosystem/relational features |

**Why serverless was good for this project:** no servers to manage, scales to zero/cost-free, fast deploy, automatic HTTPS, fits bursty low-traffic student demo. **Why managed DB was necessary:** serverless statelessness forces externalising state.

---

## 8. Likely viva questions & model answers

1. **Define cloud computing. Which NIST characteristics does your project demonstrate?**
   On-demand network access to a shared pool of configurable resources provisioned/released with minimal effort. PSL2Speech shows on-demand self-service (Neon/Vercel setup), broad network access (HTTPS site), resource pooling (multi-tenant platforms), rapid elasticity (serverless auto-scaling), measured service (dashboards/quotas).

2. **Which cloud service/deployment models are you using?**
   Public cloud; **FaaS/PaaS** (Vercel serverless functions + managed build/hosting) and **DBaaS** (Neon managed Postgres via Marketplace). Local dev is a private environment; production is public cloud. We manage app code/schema/config, not servers/OS/DB engine.

3. **What is serverless computing? What are its advantages and drawbacks?**
   Event-driven FaaS where the provider manages servers and scales automatically per request, billed by usage. Advantages: no ops, auto-scaling, pay-per-use/free tiers, fast deploys. Drawbacks: stateless/ephemeral local storage, cold starts, execution/time/payload limits, harder debugging, vendor lock-in, per-instance memory limits.

4. **Why did sign-up work but sign-in fail? Explain with cloud concepts.**
   Serverless functions are stateless and `/tmp` is ephemeral and per-instance. Registration wrote to one instance's SQLite; login/refresh requests hit another/cold instance with a separate empty DB → user/session not found → 401. Fixed by externalising state to Neon Postgres.

5. **Why SQLite locally but Postgres in production?**
   SQLite is ideal for local single-machine dev: zero config, file persistence `backend/psl2speech.db`. In production, serverless instances have no shared persistent filesystem; Postgres is a networked multi-client durable DB with concurrency, pooling, managed backups and SSL fit for distributed stateless compute. SQLAlchemy abstracts both (same models; SQLite-specific triggers/migrations guarded).

6. **What is connection pooling and why did you need Neon's pooled URL?**
   Serverless functions create many short-lived DB connections; Postgres has connection limits and each TLS handshake is expensive. Neon's pooled endpoint (PgBouncer) multiplexes many client connections over a few server connections. In transaction pooling mode, session-level prepared statements break, so psycopg3 uses `prepare_threshold=None`. `pool_pre_ping=True` discards dead connections.

7. **What is a cold start? How does it affect your app?**
   Delay when a new function instance starts (download code/runtime, import modules, initialise DB engine). First request after idle may be slower; subsequent requests reuse warm instance. Mitigations: small dependency set, excluded test/docs from bundle, `maxDuration` adequate, health checks, optionally paid provisioned concurrency or an always-on alternative. Neon also has compute autosuspend/resume latency on free plan.

8. **Explain shared responsibility model for your deployment.**
   Vercel/Neon secure physical data centres, hardware, hypervisors, network, TLS edge, managed Postgres patching/backups, secret storage encryption. We are responsible for application vulnerabilities (auth/RBAC/XSS/SQLi), secure coding/validation, dependency updates, environment configuration, secrets hygiene, DB schema/access roles, monitoring. Cloud security is not outsourced just by using a provider.

9. **What is vendor lock-in? How did you mitigate it?**
   Dependence on provider-specific APIs/configs making migration costly. Here Vercel conventions (`main.py`, `vercel.json`) and Marketplace integration are somewhat Vercel-specific, but FastAPI app is standard and we also maintain a Dockerfile/Render blueprint, and Neon uses standard Postgres URL/driver. Could further mitigate with Docker-based deploy to any container host/managed Postgres.

10. **How do you manage configuration and secrets across environments?**
    Environment variables (12-factor): local `.env`/`.env.local` gitignored; production Vercel encrypted env vars (`ENV=production`, `COOKIE_SECURE=true`, generated secrets, Neon `DATABASE_URL`). Pydantic settings validate at startup; production misconfiguration fails closed. Never commit secrets or print them. Note incident: `ALLOWED_ORIGINS` parsing broke startup, showing typed config and careful env formatting matter.

11. **How would you set up CI/CD for this project?**
    Current: manual `vercel deploy --prod` from CLI. Improved: connect GitHub repo → Vercel builds preview deployment on PR and production on merge to `main`; run pytest + frontend build/lint as required checks in GitHub Actions/Vercel CI; use isolated preview database branches on Neon for preview environments; automated smoke tests on `/api/health` and auth flow after deploy; one-click rollback by promoting a previous immutable deployment.

12. **How do you achieve high availability and disaster recovery on a free budget?**
    Managed platforms provide redundant infrastructure and managed DB backups/PITR (Neon point-in-time recovery/restore/branching). Code deployments immutable and rollbackable. Documented DB credentials and deployment commands. Free tier limits mean no SLA—for production-critical, upgrade with replicas, multi-region, monitoring/alerting, and periodic restore drills. Backups don't count unless restore is tested.

13. **How does scaling work in your architecture? What is the bottleneck?**
    Vercel scales function instances horizontally with demand. Stateless app scales easily; bottleneck is the stateful DB (connections, query throughput, compute/storage) and remote TTS latency/external service. Neon autoscales compute and benefits from pooling; caching/optimised indexes/short transactions mitigate. In-memory rate limits don't share state across instances.

14. **Why put frontend and API on the same origin?**
    Simplifies security: HttpOnly cookies and SameSite=Lax work without cross-site CORS credential configuration; relative `/api` requests; one deployment/domain/TLS certificate; CSRF model simpler. Trade-off: frontend and backend scale/deploy together as one function.

15. **How is the KRR/inference engine handled in the cloud?**
    Locally it runs as a separate SWI-Prolog service on loopback port 8100. On Vercel it is disabled (`PSL_ENGINE_ENABLED=false`) because bundling SWI-Prolog/PyTorch or running a second long-lived service doesn't fit free serverless easily; live translator home uses verified phrases + neural TTS. The backend handles engine absence gracefully (reports disabled/offline; no crash). Could deploy engine as separate container/VM and set `PSL_ENGINE_URL` + API key if needed.

16. **What is the role of the health check endpoint?**
    `/api/health` returns service status, environment, database connectivity (`ok`), TTS provider/voices and inference engine flags. Useful for deployment smoke tests, uptime monitors, load balancer checks, and quick debugging. It excludes secret details; `/api/*` default rate limiting excludes health.

17. **What is multi-tenancy and how does it apply?**
    Shared infrastructure serves multiple customers/projects. Vercel/Neon pool resources across tenants (our function runs on shared platform, Neon DB is logically isolated per project/tenant). Within our app, multiple users share one DB, isolated logically by authentication + RBAC + ownership checks — so application-level authorisation is essential.

18. **What cloud security threats matter most here?**
    Misconfigured env/secret exposure (env vars/tokens), compromised Neon credentials, dependency supply chain, DDoS/abuse, insecure serverless config (permissive CORS, missing security headers), public DB exposure, account takeover (covered via Argon2id/2FA/rotation), excessive logging of sensitive data. Controls: least privilege, secret encryption, TLS/SSL, pinned deps, rate limits, monitoring; DDoS largely absorbed by platform edge.

19. **Why not keep SQLite and just use a paid/VPS server?**
    A single VPS with persistent disk and always-on process would fix SQLite persistence and allow running the KRR engine, but costs money/card and requires OS patching, backups, TLS, scaling, monitoring. Vercel + Neon is free/no-card and managed, fitting the constraint; trade-off is statelessness/vendor dependency.

20. **What are the limitations of your current deployment and next improvements?**
    No automatic GitHub deploy yet (manual CLI); seeded demo accounts with known password enabled; KRR engine disabled online; single region; free-tier quotas/cold starts; in-memory rate limits per instance; no external monitoring/alerting/cost alerts; preview environment DB strategy absent. Next: connect Git CI/CD, disable demo seeds, external monitoring + tests, rate-limit store (Redis), preview Neon branches, more CDN caching, optional containerized engine.

---

## 9. Command cheat-sheet (know what each does)

```powershell
# Link/status
vercel link
vercel env ls --environment production

# Marketplace Neon (free, no card)
vercel integration discover --category storage
vercel integration accept-terms neon --yes
vercel install neon --name psl2speech-db --no-claim

# Remove an env var (e.g. old SQLite DATABASE_URL)
vercel env rm DATABASE_URL --environment production --project <project> --scope <team> --confirm-name DATABASE_URL

# Deploy production from repo root
vercel deploy --prod --yes
vercel --version

# Local logs/build debugging
vercel logs <deployment-url>
```

**Files to know:**

- `vercel.json` — build command + function config (`maxDuration`, `excludeFiles`).
- `main.py` — Vercel entrypoint exposing FastAPI `app`.
- `requirements.txt` — root function dependencies incl. `psycopg[binary]`.
- `backend/app/database.py` — engine creation, Postgres URL normalisation, pooling/prepare settings, SQLite-only FK hook.
- `backend/app/config.py` — pydantic settings/env parsing, Vercel `/tmp` default, production fail-closed validation.
- `Dockerfile` / `render.yaml` — portable container/Render alternative.
- `docs/SECURITY.md` — full security design; `docs/API.md` — REST reference.

---

## 10. Last-minute flashcards

- **NIST 5:** on-demand self-service, broad network access, resource pooling, rapid elasticity, measured service.
- **Models:** IaaS (infra), PaaS (platform), SaaS (software), FaaS/serverless (functions, event-driven); **DBaaS** managed DB. Deployment: public, private, hybrid, community.
- **Stack:** Vercel serverless Python function + static React build same origin + Neon managed Postgres free + edge-tts neural Urdu TTS; SWI-Prolog KRR engine local only.
- **Bug → fix:** ephemeral per-instance `/tmp` SQLite → persistent Neon Postgres (`DATABASE_URL` injected, `psycopg[binary]`, `postgresql+psycopg://`, `prepare_threshold=None`, SSL/pooler).
- **Serverless traits:** stateless, auto-scale, cold starts, per-invocation limits, ephemeral disk, pay-per-use.
- **Cloud security:** shared responsibility, encrypted env vars, TLS/SSL, least privilege, pool connections, monitor health/logs.
- **Viva line:** *"Serverless compute is stateless; state belongs in a managed database. Moving SQLite from ephemeral `/tmp` to Neon Postgres fixed sign-in persistence while keeping the project free."*
