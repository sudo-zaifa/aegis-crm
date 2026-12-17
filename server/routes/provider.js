// Provider (SaaS operator) console API.
// DESIGN RULE: this module never reads tenant *content* (contact details, notes, deal
// contents, emails). It reads tenant account metadata, aggregate counts, billing/plan,
// security telemetry and its own audit trail. Content is only reachable through a
// tenant-approved, time-boxed, read-only support session (see /support-access).
import { Router } from 'express';
import crypto from 'node:crypto';
import { all, one, run, id, now, tx, dbInfo } from '../lib/db.js';
import { hashPassword, verifyPassword, signToken, newWrappedDek, forgetDek, verifyTotp } from '../lib/crypto.js';
import { config } from '../lib/config.js';
import { wrap, bad, notFound, HttpError, audit, securityEvent, requireProvider, rateLimit, str, oneOf, num, isEmail } from '../lib/http.js';

const r = Router();
const AUTH = requireProvider();
const CONTENT_TABLES = ['contacts', 'companies', 'deals', 'activities', 'tasks'];

export const DATA_ACCESS_POLICY = {
  role: 'Data processor (acting on documented instructions of each client, the data controller)',
  visible: [
    { item: 'Workspace account details', detail: 'Name, slug, plan, status, billing email, industry, country, created date', basis: 'Contract performance & billing' },
    { item: 'Workspace users (account admin)', detail: 'Owner/admin contact for account management; role and last sign-in for all users', basis: 'Contract performance, security' },
    { item: 'Aggregate usage metrics', detail: 'Counts of seats, records, AI requests, storage estimate — never the records themselves', basis: 'Billing, capacity planning, fair-use limits' },
    { item: 'Security telemetry', detail: 'Failed logins, lockouts, MFA failures, IP addresses of auth events', basis: 'Legitimate interest: platform security & abuse prevention' },
    { item: 'Provider audit trail', detail: 'Every action taken by provider staff, also visible to the client', basis: 'Accountability' },
  ],
  hidden: [
    { item: 'Client CRM content', detail: 'Contacts, companies, deals, notes, emails, tasks, AI prompts/outputs' },
    { item: 'Encrypted personal data', detail: 'Contact emails, phones and notes are encrypted with a per-client key' },
    { item: 'Client audit logs of their own users', detail: 'Who viewed/edited which record inside the client workspace' },
  ],
  exceptional: [
    { item: 'Support access', detail: 'Only after a client owner approves a specific request; read-only; time-boxed (max ' + config.supportAccessMaxMin + ' min); PII masked; every page view logged to the client audit log' },
    { item: 'Legal obligation', detail: 'Only on a valid, binding legal order; client notified unless legally prohibited' },
  ],
};

// ---------------- Auth ----------------
r.post('/auth/login', rateLimit({ name: 'plogin', windowMs: 15 * 60_000, max: 20 }), wrap(async (req, res) => {
  const email = str(req.body.email, { required: true, name: 'Email' }).toLowerCase();
  const a = await one('SELECT * FROM provider_admins WHERE email = ?', email);
  const generic = new HttpError(401, 'Invalid email or password');
  if (!a) { verifyPassword('x', 'scrypt$AAAA$AAAA'); await securityEvent('provider', 'login_failed', null, req); throw generic; }
  if (a.locked_until && new Date(a.locked_until) > new Date()) throw new HttpError(423, 'Account temporarily locked. Try again later.');
  if (!verifyPassword(String(req.body.password || ''), a.password_hash)) {
    const f = a.failed_logins + 1;
    await run('UPDATE provider_admins SET failed_logins = ?, locked_until = ? WHERE id = ?', f >= 5 ? 0 : f, f >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null, a.id);
    await securityEvent('provider', f >= 5 ? 'account_locked' : 'login_failed', null, req);
    throw generic;
  }
  if (a.totp_secret) {
    if (!req.body.totp) return res.json({ mfaRequired: true });
    if (!verifyTotp(a.totp_secret, req.body.totp)) throw new HttpError(401, 'Invalid authentication code');
  }
  await run('UPDATE provider_admins SET failed_logins = 0, locked_until = NULL, last_login = ? WHERE id = ?', now(), a.id);
  req.actor = { type: 'provider', id: a.id, label: a.email };
  await audit(req, 'provider.login', 'provider_admin', a.id);
  res.json({ token: signToken({ typ: 'provider', sub: a.id, tv: a.token_version }, 240) });
}));

r.get('/me', AUTH, (req, res) => res.json({ id: req.admin.id, name: req.admin.name, email: req.admin.email, maxTenants: config.maxTenants }));
// What the platform is connected to. Reports configuration state only, never secret values.
r.get('/platform', AUTH, (_req, res) => {
  const d = dbInfo();
  res.json({
    database: { kind: d.kind, label: d.label, ssl: d.kind === 'postgres' ? config.dbSsl : null, schema: d.kind === 'postgres' ? config.dbSchema : null },
    ai: { provider: config.ai.provider, model: config.ai.model || null, anthropicKey: !!config.ai.anthropicKey, openaiKey: !!config.ai.openaiKey, openaiBaseUrl: config.ai.openaiKey ? config.ai.openaiBaseUrl : null },
    security: { masterKeyFromEnv: !!process.env.MASTER_KEY, jwtFromEnv: !!process.env.JWT_SECRET, production: config.isProd },
    limits: { maxTenants: config.maxTenants, supportAccessMaxMin: config.supportAccessMaxMin },
  });
});
r.get('/data-policy', AUTH, (_req, res) => res.json(DATA_ACCESS_POLICY));
r.get('/plans', AUTH, (_req, res) => res.json(config.plans));

// ---------------- Metadata helpers (counts only) ----------------
async function countsByTenant(table) {
  return new Map((await all(`SELECT tenant_id, COUNT(*) n FROM ${table} GROUP BY tenant_id`)).map((x) => [x.tenant_id, x.n]));
}
async function tenantMetrics() {
  const c = Object.fromEntries(await Promise.all(CONTENT_TABLES.map(async (t) => [t, await countsByTenant(t)])));
  const users = new Map((await all("SELECT tenant_id, COUNT(*) n FROM users WHERE status = 'active' GROUP BY tenant_id")).map((x) => [x.tenant_id, x.n]));
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const ai = new Map((await all('SELECT tenant_id, COUNT(*) n FROM ai_usage WHERE created_at >= ? GROUP BY tenant_id', monthStart.toISOString())).map((x) => [x.tenant_id, x.n]));
  const lastActive = new Map((await all("SELECT tenant_id, MAX(last_login) t FROM users GROUP BY tenant_id")).map((x) => [x.tenant_id, x.t]));
  const sec = new Map((await all("SELECT tenant_id, COUNT(*) n FROM security_events WHERE type IN ('login_failed','account_locked','mfa_failed','login_while_locked') AND created_at >= ? GROUP BY tenant_id", new Date(Date.now() - 7 * 864e5).toISOString())).map((x) => [x.tenant_id, x.n]));
  return (tid) => {
    const records = CONTENT_TABLES.reduce((a, t) => a + (c[t].get(tid) || 0), 0);
    return {
      seats: users.get(tid) || 0, contacts: c.contacts.get(tid) || 0, deals: c.deals.get(tid) || 0, records,
      storageKb: Math.round(records * 1.4 + (c.activities.get(tid) || 0) * 2.2), aiMonth: ai.get(tid) || 0,
      lastActive: lastActive.get(tid) || null, securityAlerts7d: sec.get(tid) || 0,
    };
  };
}
const publicTenant = (t, m) => ({
  id: t.id, name: t.name, slug: t.slug, plan: t.plan, status: t.status, billing_email: t.billing_email, industry: t.industry,
  country: t.country, currency: t.currency, created_at: t.created_at, suspended_reason: t.suspended_reason,
  dpa_accepted: !!t.dpa_accepted_at, ai_enabled: !!t.ai_enabled, ai_mode: t.ai_mode, mrr: t.status === 'active' ? config.plans[t.plan]?.priceUsd || 0 : 0, metrics: m,
});

// ---------------- Overview ----------------
r.get('/overview', AUTH, wrap(async (req, res) => {
  const tenants = await all('SELECT * FROM tenants WHERE deleted_at IS NULL');
  const m = await tenantMetrics();
  const byPlan = {}, byStatus = {};
  let mrr = 0, seats = 0, records = 0;
  for (const t of tenants) {
    byPlan[t.plan] = (byPlan[t.plan] || 0) + 1; byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    const x = m(t.id); seats += x.seats; records += x.records;
    if (t.status === 'active') mrr += config.plans[t.plan]?.priceUsd || 0;
  }
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    days.push({ day: d.slice(5), ai: 0, logins: 0 });
  }
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  for (const x of await all("SELECT substr(created_at,1,10) d, COUNT(*) n FROM ai_usage WHERE created_at >= ? GROUP BY d", since)) { const e = days.find((y) => y.day === x.d.slice(5)); if (e) e.ai = x.n; }
  for (const x of await all("SELECT substr(created_at,1,10) d, COUNT(*) n FROM security_events WHERE type = 'login_success' AND created_at >= ? GROUP BY d", since)) { const e = days.find((y) => y.day === x.d.slice(5)); if (e) e.logins = x.n; }
  const alerts = await all("SELECT s.type, s.realm, s.ip, s.created_at, t.name tenant FROM security_events s LEFT JOIN tenants t ON t.id = s.tenant_id WHERE s.type IN ('login_failed','account_locked','mfa_failed','login_while_locked') ORDER BY s.id DESC LIMIT 12");
  res.json({
    capacity: { used: tenants.length, max: config.maxTenants }, mrr, arr: mrr * 12, seats, records, byPlan, byStatus, days, alerts,
    pendingSupport: (await one("SELECT COUNT(*) n FROM support_access WHERE status = 'pending'")).n,
    activeSupport: (await one("SELECT COUNT(*) n FROM support_access WHERE status = 'approved' AND expires_at > ?", now())).n,
  });
}));

// ---------------- Tenants ----------------
r.get('/tenants', AUTH, wrap(async (req, res) => {
  const m = await tenantMetrics();
  res.json((await all('SELECT * FROM tenants WHERE deleted_at IS NULL ORDER BY created_at DESC')).map((t) => publicTenant(t, m(t.id))));
}));

r.post('/tenants', AUTH, wrap(async (req, res) => {
  const count = (await one('SELECT COUNT(*) n FROM tenants WHERE deleted_at IS NULL')).n;
  if (count >= config.maxTenants) throw bad(`Capacity reached: this deployment is licensed for ${config.maxTenants} client workspaces`);
  const name = str(req.body.name, { required: true, name: 'Company name', max: 120 });
  const slug = str(req.body.slug, { required: true, name: 'Workspace ID', max: 40 }).toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) throw bad('Workspace ID must be 3–40 lowercase letters, numbers or dashes');
  if (await one('SELECT 1 FROM tenants WHERE slug = ?', slug)) throw bad('That workspace ID is taken');
  const plan = oneOf(req.body.plan, Object.keys(config.plans), 'plan', 'starter');
  const ownerName = str(req.body.owner_name, { required: true, name: 'Owner name', max: 120 });
  const ownerEmail = str(req.body.owner_email, { required: true, name: 'Owner email', max: 200 }).toLowerCase();
  if (!isEmail(ownerEmail)) throw bad('Owner email looks invalid');
  const billing = str(req.body.billing_email, { max: 200 }) || ownerEmail;
  const tempPw = `Wel-${crypto.randomBytes(6).toString('base64url')}7c`;
  const tid = id('tn');
  await tx(async () => {
    await run(`INSERT INTO tenants (id, name, slug, plan, status, billing_email, industry, country, currency, dek_wrapped, created_at)
         VALUES (?,?,?,?, 'active', ?,?,?,?,?,?)`, tid, name, slug, plan, billing, str(req.body.industry, { max: 80 }), str(req.body.country, { max: 60 }),
      oneOf(req.body.currency, ['USD', 'PKR', 'EUR', 'GBP', 'AED', 'SAR'], 'currency', 'USD'), newWrappedDek(), now());
    await run(`INSERT INTO users (id, tenant_id, email, name, role, password_hash, must_change_pw, created_at) VALUES (?,?,?,?, 'owner', ?, 1, ?)`,
      id('us'), tid, ownerEmail, ownerName, hashPassword(tempPw), now());
  });
  req.auditTenant = tid;
  await audit(req, 'provider.tenant_provision', 'tenant', tid, { plan });
  res.status(201).json({ id: tid, slug, owner: { email: ownerEmail, temporaryPassword: tempPw }, loginUrl: `/login?workspace=${slug}` });
}));

r.get('/tenants/:id', AUTH, wrap(async (req, res) => {
  const t = await one('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', req.params.id); if (!t) throw notFound('Workspace');
  const m = (await tenantMetrics())(t.id);
  const users = (await all('SELECT id, name, email, role, status, last_login, CASE WHEN totp_secret IS NOT NULL THEN 1 ELSE 0 END AS mfa FROM users WHERE tenant_id = ? ORDER BY role', t.id))
    .map((u) => ({ id: u.id, role: u.role, status: u.status, last_login: u.last_login, mfa: !!u.mfa, name: ['owner', 'admin'].includes(u.role) ? u.name : undefined, email: ['owner', 'admin'].includes(u.role) ? u.email : undefined }));
  const security = await all('SELECT type, ip, created_at FROM security_events WHERE tenant_id = ? ORDER BY id DESC LIMIT 25', t.id);
  const support = await all('SELECT id, requested_by_label, reason, duration_min, status, decided_at, expires_at, created_at FROM support_access WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20', t.id);
  const providerActions = await all("SELECT actor_label, action, created_at, meta FROM audit_logs WHERE tenant_id = ? AND actor_type IN ('provider','provider_support') ORDER BY id DESC LIMIT 30", t.id);
  const aiByFeature = await all('SELECT feature, COUNT(*) n FROM ai_usage WHERE tenant_id = ? AND created_at >= ? GROUP BY feature', t.id, new Date(Date.now() - 30 * 864e5).toISOString());
  const plan = config.plans[t.plan];
  res.json({ ...publicTenant(t, m), limits: plan, users, security, support, providerActions, aiByFeature });
}));

r.patch('/tenants/:id', AUTH, wrap(async (req, res) => {
  const t = await one('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', req.params.id); if (!t) throw notFound('Workspace');
  const p = {};
  if (req.body.plan !== undefined) p.plan = oneOf(req.body.plan, Object.keys(config.plans), 'plan');
  if (req.body.status !== undefined) {
    p.status = oneOf(req.body.status, ['active', 'suspended'], 'status');
    p.suspended_reason = p.status === 'suspended' ? str(req.body.reason, { required: true, name: 'Suspension reason', max: 300 }) : null;
  }
  if (req.body.billing_email !== undefined) { p.billing_email = str(req.body.billing_email, { max: 200 }); if (p.billing_email && !isEmail(p.billing_email)) throw bad('Billing email looks invalid'); }
  const cols = Object.keys(p);
  if (!cols.length) throw bad('Nothing to update');
  await run(`UPDATE tenants SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => p[c]), t.id);
  req.auditTenant = t.id;
  await audit(req, 'provider.tenant_update', 'tenant', t.id, p);
  res.json({ ok: true });
}));

// Offboarding with crypto-shredding.
r.delete('/tenants/:id', AUTH, wrap(async (req, res) => {
  const t = await one('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', req.params.id); if (!t) throw notFound('Workspace');
  if (req.body?.confirm !== t.slug) throw bad(`Type the workspace ID (${t.slug}) to confirm permanent deletion`);
  await tx(async () => {
    for (const tbl of [...CONTENT_TABLES, 'users', 'support_access', 'privacy_requests']) await run(`DELETE FROM ${tbl} WHERE tenant_id = ?`, t.id);
    await run("DELETE FROM audit_logs WHERE tenant_id = ? AND actor_type NOT IN ('provider')", t.id);
    await run('DELETE FROM ai_usage WHERE tenant_id = ?', t.id);
    await run("UPDATE tenants SET dek_wrapped = NULL, status = 'deleted', deleted_at = ?, slug = slug || '-deleted-' || CAST(? AS TEXT) WHERE id = ?", now(), String(Date.now()), t.id);
  });
  forgetDek(t.id);
  req.auditTenant = t.id;
  await audit(req, 'provider.tenant_delete', 'tenant', t.id, { name: t.name, cryptoShredded: true });
  res.json({ ok: true });
}));

// ---------------- Support access ----------------
r.post('/tenants/:id/support-access', AUTH, wrap(async (req, res) => {
  const t = await one('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', req.params.id); if (!t) throw notFound('Workspace');
  const reason = str(req.body.reason, { required: true, name: 'Reason', max: 500 });
  if (reason.length < 15) throw bad('Please describe the reason in more detail (15+ characters)');
  const duration = num(req.body.duration_min, { min: 15, max: config.supportAccessMaxMin, name: 'Duration (minutes)' }) || 60;
  if (await one("SELECT 1 FROM support_access WHERE tenant_id = ? AND status = 'pending'", t.id)) throw bad('A request is already waiting for the client');
  const gid = id('sa');
  await run('INSERT INTO support_access (id, tenant_id, requested_by, requested_by_label, reason, duration_min, status, created_at) VALUES (?,?,?,?,?,?,?,?)',
    gid, t.id, req.admin.id, req.admin.email, reason, duration, 'pending', now());
  req.auditTenant = t.id;
  await audit(req, 'provider.support_request', 'support_access', gid, { duration });
  res.status(201).json({ id: gid, status: 'pending' });
}));

r.post('/support-access/:gid/session', AUTH, wrap(async (req, res) => {
  const g = await one("SELECT * FROM support_access WHERE id = ?", req.params.gid); if (!g) throw notFound('Grant');
  if (g.status !== 'approved' || new Date(g.expires_at) < new Date()) throw new HttpError(403, 'This support grant is not active. The client must approve it first.');
  const minutes = Math.max(1, Math.floor((new Date(g.expires_at) - Date.now()) / 60000));
  req.auditTenant = g.tenant_id;
  await audit(req, 'provider.support_session_start', 'support_access', g.id);
  res.json({ token: signToken({ typ: 'support', sub: req.admin.id, lbl: req.admin.email, tid: g.tenant_id, gid: g.id }, minutes), expires_at: g.expires_at });
}));

// ---------------- Audit & security ----------------
r.get('/audit', AUTH, wrap(async (req, res) => {
  res.json((await all("SELECT a.actor_label, a.action, a.entity, a.entity_id, a.ip, a.meta, a.created_at, t.name tenant FROM audit_logs a LEFT JOIN tenants t ON t.id = a.tenant_id WHERE a.actor_type IN ('provider','provider_support') ORDER BY a.id DESC LIMIT 300"))
    .map((x) => ({ ...x, meta: x.meta ? JSON.parse(x.meta) : null })));
}));

r.get('/security', AUTH, wrap(async (req, res) => {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  res.json({
    byType: await all('SELECT type, realm, COUNT(*) n FROM security_events WHERE created_at >= ? GROUP BY type, realm ORDER BY n DESC', since),
    byTenant: await all("SELECT t.name tenant, s.tenant_id, COUNT(*) n FROM security_events s JOIN tenants t ON t.id = s.tenant_id WHERE s.created_at >= ? AND s.type != 'login_success' GROUP BY s.tenant_id, t.name ORDER BY n DESC LIMIT 10", since),
    mfaCoverage: await all("SELECT t.name tenant, SUM(CASE WHEN u.totp_secret IS NOT NULL THEN 1 ELSE 0 END) AS mfa, COUNT(*) AS total FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.status = 'active' GROUP BY u.tenant_id, t.name"),
  });
}));

export default r;
