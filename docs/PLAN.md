# Aegis CRM — Project Plan

**Owner:** Muhammad Huzaifa · **Status:** v1.0 built · **Last updated:** December 2026

## 1. Goal

Build a CRM that one provider can sell to **up to 100 client companies**. Each client gets an isolated workspace with strong AI features. The provider runs the platform from a separate console that shows **only what a data processor may lawfully see**.

## 2. Who uses it

| Actor | Where | What they do |
|---|---|---|
| Client owner / admin | Client app | Manage team, privacy settings, approve support access, export data, handle data-subject requests |
| Client manager / sales / viewer | Client app | Contacts, companies, pipeline, tasks, AI Copilot |
| Provider staff | Provider console | Provision workspaces, plans, suspension, usage, security, offboarding |

## 3. Legal model: who sees what

The client is the **data controller** for its customers' personal data. The provider is the **data processor**, acting only on the client's documented instructions (GDPR Article 28 baseline). As of December 2026, Pakistan's Personal Data Protection Bill is still a draft, so the GDPR baseline is the safer standard, and it is close to what the draft proposes.

| Provider CAN see | Provider CANNOT see | Only by exception |
|---|---|---|
| Workspace name, plan, status, billing email, country | Contacts, companies, deals, notes, tasks | Support access: client owner approves, read-only, PII masked, time-boxed (≤ 120 min), every page view audited |
| Owner/admin names & emails (account management) | Contact emails/phones/notes (encrypted per workspace) | Valid legal order (client notified unless prohibited) |
| Aggregate counts: seats, records, AI requests, storage | AI prompts and outputs | |
| Security telemetry: failed logins, lockouts, IPs | Client users' own audit trail | |
| Its own actions (also shown to the client) | | |

These rules are enforced in code: `server/routes/provider.js` only runs `COUNT(*)` queries against content tables. A test (`tests/security.test.js`) checks that no provider response contains client contact data.

> Not legal advice. Have a lawyer review the DPA, privacy notice and sub-processor list before selling.

## 4. Architecture

```
 Browser (React SPA)                     Node.js 22 (Express)                         SQLite (WAL)
 ┌──────────────┐  Bearer JWT (app)   ┌─────────────────────────────────┐       ┌──────────────────┐
 │ Client app   │ ──────────────────▶ │ requireTenant(role) → scoped(db) │──────▶│ tenant_id on every│
 │ /app/*       │                     │  CRM · AI · Workspace routes     │       │ row; PII fields   │
 └──────────────┘                     │                                 │       │ AES-256-GCM       │
 ┌──────────────┐  Bearer JWT (prov)  │ requireProvider() → metadata    │       └──────────────────┘
 │ Console      │ ──────────────────▶ │  only (counts, plans, security) │
 │ /console/*   │                     │                                 │──▶ Optional LLM (Anthropic /
 └──────────────┘                     │ AI engine: local ⇄ external     │    OpenAI-compatible), after
                                      │ with redaction + usage metering │    PII redaction
                                      └─────────────────────────────────┘
```

- **Multi-tenancy:** shared database, `tenant_id` on every row, with all access going through `scoped(tenantId)`. The tenant ID comes from the signed session, never from the request body.
- **Encryption:** envelope encryption. Each workspace has a random 256-bit data key wrapped by the platform master key. Emails, phones and notes are encrypted with AES-256-GCM. Email lookups use an HMAC blind index. Deleting a workspace destroys its key (crypto-shredding).
- **Auth:** scrypt password hashes, HS256 sessions with per-user token versioning for instant revocation, optional TOTP two-step verification, lockout after 5 failures, per-IP rate limits.
- **RBAC:** owner > admin > manager > sales > viewer.

## 5. AI capabilities

| Feature | Engine | Data egress |
|---|---|---|
| Lead scoring (0–100, explained factor by factor) | Always on-server | None |
| Deal risk, win probability, next best action | Always on-server | None |
| Copilot chat over live CRM data | External model if configured, else on-server | Redacted |
| Meeting notes → summary, sentiment, risks, tasks | Same | Redacted |
| Email drafting (5 purposes × 3 tones) | Same | Redacted |
| Pre-call contact brief | Same | Redacted |
| Natural-language search → filters | On-server | None |
| Duplicate detection (blind index + fuzzy name) | On-server | None |
| Redaction preview (shows exactly what a model would see) | On-server | None |

**Privacy controls (owner only):** AI on/off, on-server-only mode, and redaction on/off (behind a warning). Monthly AI quotas are set per plan, and every AI call is logged with its provider and redaction count.

## 6. Plans and capacity

| Plan | Price | Seats | Contacts | AI requests / month |
|---|---|---|---|---|
| Starter | $29 | 5 | 2,000 | 500 |
| Growth | $99 | 20 | 20,000 | 5,000 |
| Enterprise | $399 | 100 | 200,000 | 50,000 |

`MAX_TENANTS=100` is enforced at provisioning. At 100 workspaces × 20k contacts, SQLite in WAL mode on one small VM is comfortable. The data layer is isolated, so moving to PostgreSQL with row-level security is a contained change (see §8).

## 7. Delivery phases

1. **Foundation** (done): schema, tenant scoping, encryption, auth, RBAC, audit log
2. **CRM core** (done): contacts, companies, deals kanban, activities, tasks, dashboard
3. **AI layer** (done): local engine, external adapters, redaction, scoring, Copilot, summaries, email drafts
4. **Privacy Center** (done): AI controls, retention purge, support-access approvals, DSR access/erase, full export, DPA acceptance
5. **Provider console** (done): overview, provisioning, plans, suspension, offboarding, security, audit, policy page
6. **Quality** (done): 12 automated security/privacy tests, responsive UI, keyboard focus, reduced motion
7. **Next:** see roadmap

## 8. Roadmap

- PostgreSQL + row-level security; managed KMS (AWS KMS / GCP KMS) for the master key
- Email sync (Gmail/Outlook OAuth) and calendar logging
- Stripe billing and self-serve plan changes
- SSO (SAML/OIDC) for Enterprise
- CSV import with field mapping and AI de-duplication
- Webhooks and a public REST API with scoped keys
- SOC 2-style controls: backup encryption, key rotation job, vulnerability scanning in CI

## 9. Risks

| Risk | Mitigation |
|---|---|
| Cross-tenant data leak | `scoped()` data layer, tenant from token only, isolation tests in CI |
| Model provider sees PII | Redaction by default, on-server mode, redaction preview, per-call audit |
| Provider staff overreach | Console has no content routes; support access requires client approval and is fully audited |
| Credential stuffing | Lockout, rate limits, generic errors, MFA |
| Master key compromise | Keep in a secrets manager or KMS; rotate by re-wrapping workspace keys |
