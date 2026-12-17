// Data layer with two interchangeable drivers behind one async API:
//   • SQLite (default, zero-setup) — Node's built-in node:sqlite
//   • PostgreSQL — any Postgres URL: Supabase, Neon, Railway, RDS, self-hosted
// Pick by setting DATABASE_URL=postgres://… (see docs/DATABASE.md). SQL is written once in
// a portable dialect with `?` placeholders; the Postgres driver rewrites them to $1…$n.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';

const TABLES = `
CREATE TABLE IF NOT EXISTS provider_admins (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, totp_secret TEXT, failed_logins INTEGER DEFAULT 0,
  locked_until TEXT, token_version INTEGER DEFAULT 0, last_login TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL,
  plan TEXT NOT NULL DEFAULT 'starter', status TEXT NOT NULL DEFAULT 'active',
  billing_email TEXT, industry TEXT, country TEXT, currency TEXT DEFAULT 'USD',
  dek_wrapped TEXT, ai_enabled INTEGER DEFAULT 1, ai_mode TEXT DEFAULT 'auto',
  ai_redaction INTEGER DEFAULT 1, retention_days INTEGER DEFAULT 0,
  dpa_accepted_at TEXT, created_at TEXT NOT NULL, suspended_reason TEXT, deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'sales',
  password_hash TEXT NOT NULL, status TEXT DEFAULT 'active', must_change_pw INTEGER DEFAULT 0,
  failed_logins INTEGER DEFAULT 0, locked_until TEXT, totp_secret TEXT,
  token_version INTEGER DEFAULT 0, last_login TEXT, created_at TEXT NOT NULL,
  UNIQUE (tenant_id, email)
);
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL, domain TEXT, industry TEXT, size TEXT, city TEXT,
  owner_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  company_id TEXT, first_name TEXT NOT NULL, last_name TEXT,
  email_enc TEXT, email_bidx TEXT, phone_enc TEXT, title TEXT,
  status TEXT DEFAULT 'lead', source TEXT, owner_id TEXT, tags TEXT DEFAULT '[]',
  lead_score INTEGER, score_reasons TEXT, consent_marketing INTEGER DEFAULT 0, consent_at TEXT,
  last_contacted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL, contact_id TEXT, company_id TEXT, amount DOUBLE PRECISION DEFAULT 0,
  stage TEXT DEFAULT 'qualification', probability INTEGER, close_date TEXT,
  owner_id TEXT, ai_risk TEXT, ai_next_action TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT
);
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL, subject TEXT, body_enc TEXT, contact_id TEXT, deal_id TEXT,
  sentiment DOUBLE PRECISION, user_id TEXT, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL, due_date TEXT, status TEXT DEFAULT 'open', priority TEXT DEFAULT 'medium',
  contact_id TEXT, deal_id TEXT, assignee_id TEXT, source TEXT DEFAULT 'manual', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id @SERIAL@, tenant_id TEXT, actor_type TEXT NOT NULL,
  actor_id TEXT, actor_label TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT,
  ip TEXT, meta TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_usage (
  id @SERIAL@, tenant_id TEXT NOT NULL, user_id TEXT,
  feature TEXT NOT NULL, provider TEXT NOT NULL, tokens_in INTEGER DEFAULT 0,
  tokens_out INTEGER DEFAULT 0, redactions INTEGER DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS support_access (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL, requested_by_label TEXT, reason TEXT NOT NULL,
  duration_min INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT, decided_at TEXT, expires_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS privacy_requests (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL, subject_label TEXT, status TEXT DEFAULT 'completed',
  handled_by TEXT, created_at TEXT NOT NULL, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS security_events (
  id @SERIAL@, tenant_id TEXT, realm TEXT NOT NULL,
  type TEXT NOT NULL, ip TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_contacts_t ON contacts(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_contacts_bidx ON contacts(tenant_id, email_bidx);
CREATE INDEX IF NOT EXISTS ix_deals_t ON deals(tenant_id, stage);
CREATE INDEX IF NOT EXISTS ix_acts_t ON activities(tenant_id, contact_id, occurred_at);
CREATE INDEX IF NOT EXISTS ix_tasks_t ON tasks(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_audit_t ON audit_logs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS ix_ai_t ON ai_usage(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sec_t ON security_events(tenant_id, created_at);
`;
const ALL_TABLES = ['provider_admins', 'tenants', 'users', 'companies', 'contacts', 'deals', 'activities', 'tasks', 'audit_logs', 'ai_usage', 'support_access', 'privacy_requests', 'security_events'];

// ---------------------------------------------------------------- SQLite driver
async function sqliteDriver(file) {
  const { DatabaseSync } = await import('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(TABLES.replaceAll('@SERIAL@', 'INTEGER PRIMARY KEY AUTOINCREMENT'));
  const norm = (p) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));
  return {
    kind: 'sqlite',
    label: `SQLite (${file === ':memory:' ? 'in-memory' : path.relative(config.root, file) || file})`,
    async all(sql, p) { return db.prepare(sql).all(...norm(p)); },
    async one(sql, p) { return db.prepare(sql).get(...norm(p)); },
    async run(sql, p) { return { changes: Number(db.prepare(sql).run(...norm(p)).changes) }; },
    async tx(fn) {
      // node:sqlite is synchronous, so the callback's awaits resolve without yielding to I/O:
      // no other request can interleave statements inside this transaction.
      db.exec('BEGIN');
      try { const r = await fn(this); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async reset() { db.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(file + s, { force: true }); },
    async close() { db.close(); },
  };
}

// ---------------------------------------------------------------- PostgreSQL driver
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

async function pgDriver(url) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, (v) => Number(v)); // BIGINT (COUNT/SUM/BIGSERIAL) → number
  pg.types.setTypeParser(1700, (v) => Number(v)); // NUMERIC → number
  const schema = config.dbSchema;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a lowercase SQL identifier');
  const pool = new pg.Pool({
    connectionString: url,
    max: config.dbPoolMax,
    ssl: config.dbSsl === 'off' ? false
      : config.dbSsl === 'verify' ? { rejectUnauthorized: true, ...(config.dbSslCa ? { ca: fs.readFileSync(config.dbSslCa, 'utf8') } : {}) }
        : { rejectUnauthorized: false },
    application_name: 'aegis-crm',
  });
  // Every connection works inside the app's private schema (not "public").
  pool.on('connect', (c) => c.query(`SET search_path TO ${schema}`).catch(() => {}));
  const store = new AsyncLocalStorage();
  const exec = (sql, p) => (store.getStore() || pool).query(toPg(sql), p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)));

  const migrate = async () => {
    const c = await pool.connect();
    try {
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await c.query(`SET search_path TO ${schema}`);
      await c.query(TABLES.replaceAll('@SERIAL@', 'BIGSERIAL PRIMARY KEY'));
      // Defence in depth for Supabase: enable RLS with no policies, so even if this schema were
      // ever exposed through the Data API with the anon/authenticated keys, it returns nothing.
      // The app's own connection (table owner) is unaffected.
      for (const t of ALL_TABLES) await c.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
      const roles = (await c.query("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated')")).rows.map((r) => r.rolname);
      for (const r of roles) await c.query(`REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM ${r}; REVOKE USAGE ON SCHEMA ${schema} FROM ${r}`);
    } finally { c.release(); }
  };
  await migrate();

  const host = (() => { try { return new URL(url).hostname; } catch { return 'postgres'; } })();
  try { if (new URL(url).port === '6543') console.warn('[db] Port 6543 is a transaction-mode pooler. Use the Supabase *Session pooler* (port 5432) or a direct connection: this app sets its schema per connection.'); } catch { /* ignore */ }
  return {
    kind: 'postgres',
    label: `PostgreSQL (${/supabase\.(co|com)$/.test(host) ? 'Supabase' : host}, schema "${schema}")`,
    async all(sql, p) { return (await exec(sql, p)).rows; },
    async one(sql, p) { return (await exec(sql, p)).rows[0]; },
    async run(sql, p) { return { changes: (await exec(sql, p)).rowCount }; },
    async tx(fn) {
      if (store.getStore()) return fn(this);
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await store.run(c, () => fn(this));
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    },
    async reset() {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await migrate();
    },
    async close() { await pool.end(); },
  };
}

// ---------------------------------------------------------------- public API
let driver;
let pending;
export function initDb() {
  if (driver) return Promise.resolve(driver);
  pending ??= (config.databaseUrl ? pgDriver(config.databaseUrl) : sqliteDriver(config.dbPath)).then((d) => (driver = d));
  return pending;
}
const d = () => { if (!driver) throw new Error('Database not initialised: await initDb() first'); return driver; };

export async function resetDb() {
  await initDb();
  await driver.reset();
  if (driver.kind === 'sqlite') { driver = undefined; pending = undefined; await initDb(); }
}
export async function closeDb() { if (driver) { await driver.close(); driver = undefined; pending = undefined; } }
export const dbInfo = () => ({ kind: driver?.kind, label: driver?.label });

export const id = (p) => `${p}_${crypto.randomBytes(9).toString('base64url')}`;
export const now = () => new Date().toISOString();

export const all = (sql, ...a) => d().all(sql, a);
export const one = (sql, ...a) => d().one(sql, a);
export const run = (sql, ...a) => d().run(sql, a);
export const tx = (fn) => d().tx(fn);

// Tenant-scoped data access. Every query against tenant-owned tables goes through here,
// so the tenant_id predicate can never be forgotten in a route handler.
const TENANT_TABLES = new Set(['users', 'companies', 'contacts', 'deals', 'activities', 'tasks', 'support_access', 'privacy_requests']);
const COL = /^[a-z_][a-z0-9_]*$/;

export function scoped(tenantId) {
  if (!tenantId) throw new Error('tenant scope required');
  const check = (t) => { if (!TENANT_TABLES.has(t)) throw new Error(`table ${t} is not tenant-scoped`); };
  const cols = (o) => { const k = Object.keys(o); for (const c of k) if (!COL.test(c)) throw new Error(`bad column ${c}`); return k; };
  return {
    tenantId,
    get(table, rowId) { check(table); return one(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`, rowId, tenantId); },
    list(table, where = '', params = [], tail = '') {
      check(table);
      return all(`SELECT * FROM ${table} WHERE tenant_id = ? ${where ? 'AND ' + where : ''} ${tail}`, tenantId, ...params);
    },
    async count(table, where = '', params = []) {
      check(table);
      return Number((await one(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ? ${where ? 'AND ' + where : ''}`, tenantId, ...params)).n);
    },
    async insert(table, row) {
      check(table);
      const r = { ...row, tenant_id: tenantId };
      const c = cols(r);
      await run(`INSERT INTO ${table} (${c.join(',')}) VALUES (${c.map(() => '?').join(',')})`, ...c.map((k) => r[k] ?? null));
      return r;
    },
    async update(table, rowId, patch) {
      check(table);
      const c = cols(patch).filter((k) => k !== 'id' && k !== 'tenant_id');
      if (!c.length) return 0;
      return (await run(`UPDATE ${table} SET ${c.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND tenant_id = ?`,
        ...c.map((k) => patch[k] ?? null), rowId, tenantId)).changes;
    },
    async remove(table, rowId) { check(table); return (await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, rowId, tenantId)).changes; },
    query(sql, ...params) {
      // Raw escape hatch: the tenant predicate must be the FIRST placeholder.
      if (!/tenant_id\s*=\s*\?/.test(sql)) throw new Error('scoped query must filter tenant_id');
      return all(sql, tenantId, ...params);
    },
  };
}
