import { Router } from 'express';
import crypto from 'node:crypto';
import { id, now, all, one, run } from '../lib/db.js';
import { hashPassword, decField } from '../lib/crypto.js';
import { config } from '../lib/config.js';
import { wrap, bad, notFound, forbidden, audit, requireTenant, str, oneOf, num, isEmail, ROLES, roleAtLeast } from '../lib/http.js';
import { serializeContact, serializeActivity } from '../lib/insights.js';
import { monthlyAiUsage } from '../ai/engine.js';

const r = Router();
const tempPassword = () => `Tmp-${crypto.randomBytes(6).toString('base64url')}9a`;
const noSupport = (req) => { if (req.actor.readOnly) throw forbidden('Not available in provider support mode'); };

// ---------------- Team ----------------
r.get('/team', requireTenant('viewer'), wrap(async (req, res) => {
  res.json((await req.db.list('users', '', [], 'ORDER BY created_at')).map((u) => ({
    id: u.id, name: u.name, email: req.actor.readOnly ? undefined : u.email, role: u.role, status: u.status, mfa: !!u.totp_secret, last_login: u.last_login, created_at: u.created_at,
  })));
}));

r.post('/team', requireTenant('admin'), wrap(async (req, res) => {
  const name = str(req.body.name, { required: true, name: 'Name', max: 120 });
  const email = str(req.body.email, { required: true, name: 'Email', max: 200 }).toLowerCase();
  if (!isEmail(email)) throw bad('Email address looks invalid');
  const role = oneOf(req.body.role, ROLES, 'role', 'sales');
  if (role === 'owner' && req.user.role !== 'owner') throw forbidden('Only an owner can add another owner');
  const plan = config.plans[req.tenant.plan];
  if (await req.db.count('users', "status = 'active'") >= plan.seats) throw bad(`Seat limit (${plan.seats}) reached on the ${plan.label} plan`);
  if (await req.db.count('users', 'email = ?', [email])) throw bad('That email is already a member of this workspace');
  const pw = tempPassword();
  const row = await req.db.insert('users', { id: id('us'), email, name, role, password_hash: hashPassword(pw), must_change_pw: 1, created_at: now() });
  await audit(req, 'team.invite', 'user', row.id, { role });
  res.status(201).json({ id: row.id, email, name, role, temporaryPassword: pw });
}));

r.patch('/team/:id', requireTenant('admin'), wrap(async (req, res) => {
  const u = await req.db.get('users', req.params.id); if (!u) throw notFound('User');
  const patch = {};
  if (req.body.role !== undefined) {
    patch.role = oneOf(req.body.role, ROLES, 'role');
    if ((patch.role === 'owner' || u.role === 'owner') && req.user.role !== 'owner') throw forbidden('Only an owner can change owner roles');
  }
  if (req.body.status !== undefined) patch.status = oneOf(req.body.status, ['active', 'disabled'], 'status');
  if (u.role === 'owner' && (patch.role && patch.role !== 'owner' || patch.status === 'disabled') && await req.db.count('users', "role = 'owner' AND status = 'active'") <= 1) throw bad('A workspace must keep at least one active owner');
  if (u.id === req.user.id && patch.status === 'disabled') throw bad('You cannot disable yourself');
  if (patch.status === 'disabled' || patch.role) patch.token_version = u.token_version + 1;
  await req.db.update('users', u.id, patch);
  await audit(req, 'team.update', 'user', u.id, { role: patch.role, status: patch.status });
  res.json({ ok: true });
}));

r.post('/team/:id/reset-password', requireTenant('admin'), wrap(async (req, res) => {
  const u = await req.db.get('users', req.params.id); if (!u) throw notFound('User');
  if (u.role === 'owner' && req.user.role !== 'owner') throw forbidden();
  const pw = tempPassword();
  await req.db.update('users', u.id, { password_hash: hashPassword(pw), must_change_pw: 1, token_version: u.token_version + 1, failed_logins: 0, locked_until: null });
  await audit(req, 'team.reset_password', 'user', u.id);
  res.json({ temporaryPassword: pw });
}));

// ---------------- Settings & usage ----------------
r.patch('/settings', requireTenant('admin'), wrap(async (req, res) => {
  const p = {};
  if (req.body.name !== undefined) p.name = str(req.body.name, { required: true, name: 'Workspace name', max: 120 });
  if (req.body.currency !== undefined) p.currency = oneOf(req.body.currency, ['USD', 'PKR', 'EUR', 'GBP', 'AED', 'SAR'], 'currency');
  if (req.body.industry !== undefined) p.industry = str(req.body.industry, { max: 80 });
  const cols = Object.keys(p);
  if (cols.length) await run(`UPDATE tenants SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => p[c]), req.tenant.id);
  await audit(req, 'workspace.settings', 'tenant', req.tenant.id, { fields: cols });
  res.json({ ok: true });
}));

r.get('/usage', requireTenant('viewer'), wrap(async (req, res) => {
  const plan = config.plans[req.tenant.plan];
  res.json({ plan: req.tenant.plan, ...plan, seatsUsed: await req.db.count('users', "status = 'active'"), contactsUsed: await req.db.count('contacts'), aiUsed: await monthlyAiUsage(req.tenant.id) });
}));

// ---------------- Privacy center ----------------
r.get('/privacy', requireTenant('viewer'), wrap(async (req, res) => {
  const t = req.tenant;
  const aiByFeature = await all('SELECT feature, provider, COUNT(*) n, SUM(redactions) red FROM ai_usage WHERE tenant_id = ? AND created_at >= ? GROUP BY feature, provider', t.id, new Date(Date.now() - 30 * 864e5).toISOString());
  res.json({
    ai_enabled: !!t.ai_enabled, ai_mode: t.ai_mode, ai_redaction: !!t.ai_redaction, retention_days: t.retention_days,
    dpa_accepted_at: t.dpa_accepted_at, external_model: config.ai.provider !== 'local' ? config.ai.provider : null,
    encryption: { algorithm: 'AES-256-GCM', scope: 'Contact email & phone, activity notes', keyModel: 'Per-workspace data key wrapped by platform master key' },
    ai_last_30d: aiByFeature,
  });
}));

r.patch('/privacy', requireTenant('owner'), wrap(async (req, res) => {
  noSupport(req);
  const p = {};
  if (req.body.ai_enabled !== undefined) p.ai_enabled = req.body.ai_enabled ? 1 : 0;
  if (req.body.ai_mode !== undefined) p.ai_mode = oneOf(req.body.ai_mode, ['auto', 'local'], 'AI mode');
  if (req.body.ai_redaction !== undefined) p.ai_redaction = req.body.ai_redaction ? 1 : 0;
  if (req.body.retention_days !== undefined) p.retention_days = num(req.body.retention_days, { min: 0, max: 3650, name: 'Retention days' });
  if (req.body.accept_dpa) p.dpa_accepted_at = now();
  const cols = Object.keys(p);
  if (cols.length) await run(`UPDATE tenants SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => p[c]), req.tenant.id);
  await audit(req, 'privacy.settings', 'tenant', req.tenant.id, p);
  res.json({ ok: true });
}));

r.get('/audit', requireTenant('admin'), wrap(async (req, res) => {
  const where = ['tenant_id = ?'], params = [req.tenant.id];
  if (req.query.actor_type) { where.push('actor_type = ?'); params.push(String(req.query.actor_type)); }
  if (req.query.action) { where.push('action LIKE ?'); params.push(`${req.query.action}%`); }
  const rows = await all(`SELECT id, actor_type, actor_label, action, entity, entity_id, ip, meta, created_at FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 300`, ...params);
  res.json(rows.map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null })));
}));

// Support access: provider must ask, an owner must approve, access is time-boxed and read-only.
r.get('/support-access', requireTenant('admin'), wrap(async (req, res) => {
  await run("UPDATE support_access SET status = 'expired' WHERE tenant_id = ? AND status = 'approved' AND expires_at < ?", req.tenant.id, now());
  res.json((await req.db.list('support_access', '', [], 'ORDER BY created_at DESC LIMIT 50')).map((s) => ({ ...s, tenant_id: undefined })));
}));
r.post('/support-access/:id/:decision', requireTenant('owner'), wrap(async (req, res) => {
  noSupport(req);
  const g = await req.db.get('support_access', req.params.id); if (!g) throw notFound('Request');
  const d = oneOf(req.params.decision, ['approve', 'deny', 'revoke'], 'decision');
  if (d === 'revoke') {
    if (g.status !== 'approved') throw bad('Only active grants can be revoked');
    await req.db.update('support_access', g.id, { status: 'revoked', decided_at: now() });
  } else {
    if (g.status !== 'pending') throw bad('This request has already been decided');
    await req.db.update('support_access', g.id, d === 'approve'
      ? { status: 'approved', decided_by: req.user.id, decided_at: now(), expires_at: new Date(Date.now() + g.duration_min * 60_000).toISOString() }
      : { status: 'denied', decided_by: req.user.id, decided_at: now() });
  }
  await audit(req, `support_access.${d}`, 'support_access', g.id);
  res.json({ ok: true });
}));

// Full workspace export (data portability / offboarding).
r.get('/export', requireTenant('owner'), wrap(async (req, res) => {
  noSupport(req);
  const cos = new Map((await req.db.list('companies')).map((c) => [c.id, c]));
  const data = {
    exported_at: now(), workspace: { name: req.tenant.name, slug: req.tenant.slug },
    users: (await req.db.list('users')).map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status })),
    companies: [...cos.values()].map((c) => ({ ...c, tenant_id: undefined })),
    contacts: (await req.db.list('contacts')).map((c) => serializeContact(c, req.dek, { companies: cos })),
    deals: (await req.db.list('deals')).map((d) => ({ ...d, tenant_id: undefined })),
    activities: (await req.db.list('activities')).map((a) => serializeActivity(a, req.dek)),
    tasks: (await req.db.list('tasks')).map((t) => ({ ...t, tenant_id: undefined })),
  };
  await audit(req, 'privacy.workspace_export', 'tenant', req.tenant.id, { contacts: data.contacts.length });
  res.setHeader('Content-Disposition', `attachment; filename="${req.tenant.slug}-export-${now().slice(0, 10)}.json"`);
  res.json(data);
}));

// Data-subject requests for a single contact (access / erasure).
r.post('/dsr/:type/:contactId', requireTenant('admin'), wrap(async (req, res) => {
  noSupport(req);
  const type = oneOf(req.params.type, ['access', 'erase'], 'request type');
  const c = await req.db.get('contacts', req.params.contactId); if (!c) throw notFound('Contact');
  const label = `${c.first_name} ${(c.last_name || '').charAt(0)}.`;
  let payload = null;
  if (type === 'access') {
    payload = {
      contact: serializeContact(c, req.dek),
      activities: (await req.db.list('activities', 'contact_id = ?', [c.id])).map((a) => serializeActivity(a, req.dek)),
      deals: (await req.db.list('deals', 'contact_id = ?', [c.id])).map((d) => ({ title: d.title, stage: d.stage, amount: d.amount })),
      generated_at: now(), controller: req.tenant.name,
    };
  } else {
    for (const a of await req.db.list('activities', 'contact_id = ?', [c.id])) await req.db.remove('activities', a.id);
    for (const t of await req.db.list('tasks', 'contact_id = ?', [c.id])) await req.db.update('tasks', t.id, { contact_id: null });
    for (const d of await req.db.list('deals', 'contact_id = ?', [c.id])) await req.db.update('deals', d.id, { contact_id: null });
    await req.db.remove('contacts', c.id);
  }
  await req.db.insert('privacy_requests', { id: id('pr'), type, subject_label: type === 'erase' ? `${label} (erased)` : label, status: 'completed', handled_by: req.user.id, created_at: now(), completed_at: now() });
  await audit(req, `privacy.dsr_${type}`, 'contact', c.id);
  res.json({ ok: true, type, data: payload });
}));
r.get('/privacy-requests', requireTenant('admin'), wrap(async (req, res) => {
  res.json((await req.db.list('privacy_requests', '', [], 'ORDER BY created_at DESC LIMIT 100')).map((p) => ({ ...p, tenant_id: undefined })));
}));

export default r;

// Retention: purge activity notes older than each workspace's retention window.
export async function runRetention() {
  for (const t of await all('SELECT id, retention_days FROM tenants WHERE retention_days > 0 AND deleted_at IS NULL')) {
    const cutoff = new Date(Date.now() - t.retention_days * 864e5).toISOString();
    const n = (await run('DELETE FROM activities WHERE tenant_id = ? AND occurred_at < ?', t.id, cutoff)).changes;
    if (n) await run('INSERT INTO audit_logs (tenant_id, actor_type, action, entity, meta, created_at) VALUES (?,?,?,?,?,?)', t.id, 'system', 'retention.purge', 'activity', JSON.stringify({ deleted: n }), now());
  }
}
