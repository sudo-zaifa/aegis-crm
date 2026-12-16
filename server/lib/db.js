import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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
  title TEXT NOT NULL, contact_id TEXT, company_id TEXT, amount REAL DEFAULT 0,
  stage TEXT DEFAULT 'qualification', probability INTEGER, close_date TEXT,
  owner_id TEXT, ai_risk TEXT, ai_next_action TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type TEXT NOT NULL, subject TEXT, body_enc TEXT, contact_id TEXT, deal_id TEXT,
  sentiment REAL, user_id TEXT, occurred_at TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title TEXT NOT NULL, due_date TEXT, status TEXT DEFAULT 'open', priority TEXT DEFAULT 'medium',
  contact_id TEXT, deal_id TEXT, assignee_id TEXT, source TEXT DEFAULT 'manual', created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT, actor_type TEXT NOT NULL,
  actor_id TEXT, actor_label TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT,
  ip TEXT, meta TEXT, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, user_id TEXT,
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
  id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT, realm TEXT NOT NULL,
  type TEXT NOT NULL, ip TEXT, created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_contacts_t ON contacts(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_contacts_bidx ON contacts(tenant_id, email_bidx);
CREATE INDEX IF NOT EXISTS ix_deals_t ON deals(tenant_id, stage);
CREATE INDEX IF NOT EXISTS ix_acts_t ON activities(tenant_id, contact_id, occurred_at);
CREATE INDEX IF NOT EXISTS ix_tasks_t ON tasks(tenant_id, status);
CREATE INDEX IF NOT EXISTS ix_audit_t ON audit_logs(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS ix_ai_t ON ai_usage(tenant_id, created_at);
`;

let db;
export function getDb() {
  if (db) return db;
  if (config.dbPath !== ':memory:') fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  db = new DatabaseSync(config.dbPath);
  db.exec(SCHEMA);
  return db;
}

export function resetDb() {
  if (db) { db.close(); db = undefined; }
  if (config.dbPath !== ':memory:') for (const s of ['', '-wal', '-shm']) fs.rmSync(config.dbPath + s, { force: true });
  return getDb();
}

export const id = (p) => `${p}_${crypto.randomBytes(9).toString('base64url')}`;
export const now = () => new Date().toISOString();

export const all = (sql, ...a) => getDb().prepare(sql).all(...a);
export const one = (sql, ...a) => getDb().prepare(sql).get(...a);
export const run = (sql, ...a) => getDb().prepare(sql).run(...a);

export function tx(fn) {
  const d = getDb();
  d.exec('BEGIN');
  try { const r = fn(); d.exec('COMMIT'); return r; } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// Tenant-scoped data access. Every query against tenant-owned tables goes through here,
// so the tenant_id predicate can never be forgotten in a route handler.
const TENANT_TABLES = new Set(['users', 'companies', 'contacts', 'deals', 'activities', 'tasks', 'support_access', 'privacy_requests']);

export function scoped(tenantId) {
  if (!tenantId) throw new Error('tenant scope required');
  const check = (t) => { if (!TENANT_TABLES.has(t)) throw new Error(`table ${t} is not tenant-scoped`); };
  return {
    tenantId,
    get(table, rowId) { check(table); return one(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`, rowId, tenantId); },
    list(table, where = '', params = [], tail = '') {
      check(table);
      return all(`SELECT * FROM ${table} WHERE tenant_id = ? ${where ? 'AND ' + where : ''} ${tail}`, tenantId, ...params);
    },
    count(table, where = '', params = []) {
      check(table);
      return one(`SELECT COUNT(*) n FROM ${table} WHERE tenant_id = ? ${where ? 'AND ' + where : ''}`, tenantId, ...params).n;
    },
    insert(table, row) {
      check(table);
      const r = { ...row, tenant_id: tenantId };
      const cols = Object.keys(r);
      run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => r[c] ?? null));
      return r;
    },
    update(table, rowId, patch) {
      check(table);
      const cols = Object.keys(patch).filter((c) => c !== 'id' && c !== 'tenant_id');
      if (!cols.length) return 0;
      return run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND tenant_id = ?`,
        ...cols.map((c) => patch[c] ?? null), rowId, tenantId).changes;
    },
    remove(table, rowId) { check(table); return run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, rowId, tenantId).changes; },
    query(sql, ...params) {
      // Raw escape hatch: SQL must reference :tenant as the FIRST positional param.
      if (!/tenant_id\s*=\s*\?/.test(sql)) throw new Error('scoped query must filter tenant_id');
      return all(sql, tenantId, ...params);
    },
  };
}
