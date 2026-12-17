# Database setup

Aegis CRM runs on either:

| Engine | When | How |
|---|---|---|
| **SQLite** (default) | Local use, demos, single small server with a persistent disk | Nothing to configure. Data lives in `data/aegis.db`. |
| **PostgreSQL** | Production, managed hosting, hosts with ephemeral disks (Render free, Railway, Fly) | Set `DATABASE_URL` to a `postgres://` connection string. |

On startup the app creates everything it needs (schema, tables, indexes) and seeds demo data if the database is empty. There are no migrations to run by hand.

## Supabase (step by step)

1. Create a project at [supabase.com](https://supabase.com) and note the **database password** you set.
2. In the project dashboard, click **Connect** (top bar).
3. Choose **Session pooler** and copy the URI. It looks like:
   ```
   postgresql://postgres.<project-ref>:<YOUR-PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```
   - Use the **Session pooler**. It works over IPv4, which Render, Railway and most hosts need. The *Direct connection* is IPv6-only unless you buy Supabase's IPv4 add-on.
   - Don't use the *Transaction pooler* (port 6543). This app sets its schema per connection, which needs session mode.
4. Replace `<YOUR-PASSWORD>` with your database password. URL-encode special characters: `@` → `%40`, `#` → `%23`, `/` → `%2F`.
5. Set it as an environment variable where the app runs:
   - **Locally:** put `DATABASE_URL=postgresql://…` in `.env` (copy `.env.example`), then run `npm start` or `start-windows.bat`.
   - **Render:** Dashboard → your service → **Environment** → add `DATABASE_URL`, then save (it redeploys).
6. Start the app. The log prints `Database: PostgreSQL (Supabase, schema "aegis")`, and the provider console's **Platform** page shows the same.

### What the app does in your Supabase project

- Creates a private schema **`aegis`** (change it with `DATABASE_SCHEMA`) instead of using `public`, so tables are **not** exposed through Supabase's auto-generated REST/GraphQL Data API.
- Turns on **row-level security** on every table with no policies, and revokes all access from Supabase's `anon` and `authenticated` roles. Even if someone later exposes the schema in API settings, the public keys can't read anything. The app's own connection (the table owner) is unaffected.
- Contact emails, phones and notes are still encrypted by the app with per-workspace keys before they reach Supabase, so Supabase staff and anyone with a database dump see only ciphertext.

You do **not** need Supabase's `anon` key or `service_role` key. The app talks to Postgres directly; those keys are for Supabase's client libraries.

## Other Postgres providers

Any Postgres 13+ works. Paste the provider's connection string into `DATABASE_URL`:

| Provider | Where to find the URL |
|---|---|
| Neon | Dashboard → Connection details (use the pooled or direct string) |
| Railway | Postgres service → Variables → `DATABASE_URL` |
| Render Postgres | Database → Connections → Internal/External Database URL |
| AWS RDS / self-hosted | `postgresql://user:pass@host:5432/dbname` |

## Options

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — | `postgres://` or `postgresql://` URL. If unset, SQLite is used. |
| `DATABASE_SCHEMA` | `aegis` | Schema to create and use. |
| `DATABASE_SSL` | `require` (`off` for localhost) | `require`: encrypted. `verify`: encrypted and certificate checked (pair with `DATABASE_SSL_CA`). `off`: plain text, local only. |
| `DATABASE_SSL_CA` | — | Path to the CA certificate for `verify` (Supabase: Database Settings → SSL → download certificate). |
| `DATABASE_POOL_MAX` | `10` | Max connections per app instance. Keep it within your plan's connection limit. |
| `DATABASE_PATH` | `data/aegis.db` | SQLite file location when not using Postgres. |

## Important: keep the same MASTER_KEY

Contact data is encrypted with keys derived from `MASTER_KEY`. If you move the database to a new host, or restore a backup, set the **same** `MASTER_KEY` there, or the encrypted fields become unreadable. Back it up in a password manager.

## Testing against Postgres

```bash
TEST_DATABASE_URL=postgres://user:pass@host:5432/db npm test
```

The test suite uses its own schema (`aegis_test`), so it won't touch your real data. CI runs the full suite on both SQLite and PostgreSQL.
