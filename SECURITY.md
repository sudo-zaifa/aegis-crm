# Security model

## Threats considered

| # | Threat | Control | Verified by |
|---|---|---|---|
| T1 | User in workspace A reads or edits workspace B's data (IDOR) | `scoped(tenantId)` adds `tenant_id = ?` to every query; tenant ID comes only from the signed token; foreign keys checked against the caller's workspace | `tenant isolation` test |
| T2 | Low-privilege user escalates | Role rank checked per route; only owners create owners; at least one active owner is enforced; role changes revoke sessions | `RBAC` test |
| T3 | Database file or backup is stolen | PII fields encrypted with AES-256-GCM under per-workspace keys, which are wrapped by a master key kept outside the database | `encryption at rest` test |
| T4 | Provider staff browse client data | Console API has no content routes; support access needs owner approval, is read-only and masked, expires, and is logged in the client's audit log | `provider console` and `support access` tests |
| T5 | PII sent to a third-party LLM | Redaction on by default; on-server mode; per-call audit of provider and redaction count | `AI redaction` test |
| T6 | Credential stuffing or brute force | Lockout after 5 failures for 15 minutes, per-IP rate limits, generic errors, constant-work login path, optional TOTP | `brute force` test |
| T7 | Stolen session token | 8-hour expiry; "sign out everywhere" and password changes bump the token version; sessions kept in `sessionStorage`, not cookies (no CSRF surface) | — |
| T8 | XSS | React escaping, no `dangerouslySetInnerHTML` (Markdown rendered to elements), strict CSP | — |
| T9 | Clickjacking | `frame-ancestors 'none'` | — |
| T10 | Data kept longer than needed | Per-workspace retention purge (hourly), DSR erasure, crypto-shred on offboarding | `right to erasure` and `crypto-shreds` tests |

## Production checklist

- [ ] Set `JWT_SECRET` (≥ 32 random bytes) and `MASTER_KEY` (`openssl rand -base64 32`) from a secrets manager
- [ ] Change the provider admin password and turn on TOTP for provider staff
- [ ] Put the app behind TLS (Render, Fly and Railway do this automatically)
- [ ] Use an encrypted persistent volume and take encrypted backups
- [ ] Publish a DPA, privacy notice and sub-processor list (including any LLM provider)
- [ ] Turn on dependency scanning (`npm audit`) in CI

## Reporting a vulnerability

Email the maintainer via the contact details on [github.com/sudo-zaifa](https://github.com/sudo-zaifa). Please don't open a public issue.
