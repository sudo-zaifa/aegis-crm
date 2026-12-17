# Aegis CRM

**A privacy-first, AI-native, multi-tenant CRM.** One provider can run it for up to 100 client companies. Each client gets an isolated, encrypted workspace with built-in AI. The provider console shows account metadata and usage, and never the clients' customer records.

![Node](https://img.shields.io/badge/node-%E2%89%A522.5-1F7A6D) ![Tests](https://img.shields.io/badge/tests-13%20passing%20on%20SQLite%20%2B%20Postgres-1F7A6D) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

## Features

**Client workspace**
- Dashboard with pipeline value, an AI-weighted forecast, deals at risk, hot leads and contacts going cold
- Contacts, companies, a drag-and-drop pipeline, an activity timeline and tasks
- **AI Copilot** that answers questions about the live pipeline ("which deals are slipping?")
- **Notes to tasks:** paste meeting notes to get a summary, sentiment, risks and action items, then create the tasks in one click
- **Email drafting** in five purposes and three tones, using recent activity with the contact
- **Explainable lead scoring** and **deal-risk detection** with a next best action, always computed on the server
- Plain-English search ("hot leads not contacted in 30 days") and duplicate detection
- **Privacy Center:** AI on/off or on-server-only, redaction controls, data retention, data-subject access and erasure, full export, support-access approvals and the audit log
- Team management with five roles, two-step verification (TOTP) and "sign out everywhere"

**Provider console**
- Provision workspaces (capped at 100), set plans and limits, suspend or reactivate, and offboard with crypto-shredding
- Platform metrics: MRR, seats, record counts, AI usage, sign-ins
- Security telemetry: failed logins, lockouts, MFA coverage
- A support-access workflow where the client approves each request; access is read-only, masked, time-boxed and audited
- A published data-access policy page

## Security and privacy design

| Control | Implementation |
|---|---|
| Tenant isolation | `tenant_id` on every row, a `scoped()` data layer, tenant taken only from the signed token |
| Encryption at rest | AES-256-GCM per-workspace keys (envelope encryption), plus an HMAC blind index for email lookup |
| Crypto-shredding | Deleting a workspace destroys its key |
| AI privacy | Reversible pseudonymisation of names, companies, emails, phones, CNIC, cards (Luhn), IBAN, IPs and URLs before any external model call |
| Auth | scrypt, signed sessions with token versioning, TOTP MFA, lockout after 5 failures, rate limiting |
| Headers | Helmet with a strict CSP, `frame-ancestors 'none'`, `no-store` on API responses |
| Accountability | Tenant-visible audit log, including all provider actions |

See [docs/PLAN.md](docs/PLAN.md) for the full plan and legal model, and [SECURITY.md](SECURITY.md) for the threat model.

## Try it

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/sudo-zaifa/aegis-crm)

One click deploys a live copy to your own free Render account using `render.yaml`. Secrets are generated automatically, and demo data loads on first start.

**On Windows:** download the repo (Code → Download ZIP), unzip it, and double-click `start-windows.bat`. It installs, builds and opens http://localhost:8080. Node.js 22.5+ is required.
**On macOS/Linux:** `./start.sh`

## Quick start (manual)

```bash
git clone https://github.com/sudo-zaifa/aegis-crm.git
cd aegis-crm
npm install
npm run build      # build the web app
npm start          # http://localhost:8080, seeds demo data on first run
```

Development with hot reload: `npm run dev` (API on :8080, web on :5173).

**Demo logins**

| Where | Workspace | Email | Password |
|---|---|---|---|
| Client app `/login` | `margalla` | `sara@margalla.demo` (owner) | `Demo#2026pass` |
| | `margalla` | `hina@margalla.demo` (sales) · `viewer@margalla.demo` | `Demo#2026pass` |
| Provider console `/console/login` | — | `admin@aegis-crm.dev` | `Provider#2026` |

Change these before any real use: set `PROVIDER_ADMIN_PASSWORD` and `DEMO_PASSWORD`, or reseed with your own data.

## Database: SQLite or Supabase/PostgreSQL

SQLite works out of the box. To use **Supabase** (or Neon, Railway, RDS, or any Postgres), set one variable:

```bash
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

The app creates its tables in a private `aegis` schema, turns on row-level security, and locks out Supabase's public API roles. Full guide: **[docs/DATABASE.md](docs/DATABASE.md)**. The provider console's **Platform** page shows what's connected.

## Configuration

Copy `.env.example` to `.env`.

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Session signing secret (required in production) |
| `MASTER_KEY` | 32-byte base64 key-encryption key (required in production; keep it in a secrets manager) |
| `DATABASE_URL` | Postgres/Supabase connection string (optional; SQLite is used when unset). See [docs/DATABASE.md](docs/DATABASE.md) |
| `DATABASE_PATH` | SQLite file location (use a persistent volume) |
| `MAX_TENANTS` | Workspace cap (default 100) |
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` (+ `OPENAI_BASE_URL`) | Optional external model; without one, AI runs fully on the server |
| `AI_MODEL` | Model name for the chosen provider |

## Tests

```bash
npm test                                            # SQLite
TEST_DATABASE_URL=postgres://… npm test             # PostgreSQL / Supabase
```

The 13 end-to-end tests run on both databases in CI. They cover cross-tenant access, RBAC, encryption at rest, provider data boundaries, the support-access lifecycle, lockout, suspension, redaction, the AI features, the AI kill switch, right to erasure, and tenant cap plus crypto-shredding, and partial updates.

## Deploy

- **Docker:** `docker build -t aegis-crm . && docker run -p 8080:8080 -v aegis-data:/app/data -e JWT_SECRET=... -e MASTER_KEY=... aegis-crm`
- **Render:** `render.yaml` is included. Create a new Blueprint from this repo and attach a disk at `/app/data`.
- Any Node 22 host with a persistent disk works (Railway, Fly.io, a VPS).

## Tech

Node.js 22 (Express), SQLite via built-in `node:sqlite` or PostgreSQL via `pg`, React 18 + Vite, hand-built SVG charts. Three runtime dependencies (`express`, `helmet`, `pg`).

## License

MIT © Muhammad Huzaifa
