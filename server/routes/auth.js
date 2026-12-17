import { Router } from 'express';
import { one, run, now } from '../lib/db.js';
import { verifyPassword, hashPassword, passwordProblems, signToken, newTotpSecret, verifyTotp } from '../lib/crypto.js';
import { config } from '../lib/config.js';
import { wrap, bad, HttpError, audit, securityEvent, requireTenant, rateLimit, str } from '../lib/http.js';

const r = Router();
const LOCK_AFTER = 5;
const LOCK_MIN = 15;

r.post('/login', rateLimit({ name: 'login', windowMs: 15 * 60_000, max: 30 }), wrap(async (req, res) => {
  const workspace = str(req.body.workspace, { required: true, name: 'Workspace', max: 60 }).toLowerCase();
  const email = str(req.body.email, { required: true, name: 'Email', max: 200 }).toLowerCase();
  const password = String(req.body.password || '');
  const generic = new HttpError(401, 'Invalid workspace, email or password');

  const tenant = await one('SELECT * FROM tenants WHERE slug = ? AND deleted_at IS NULL', workspace);
  if (!tenant) { verifyPassword(password, 'scrypt$AAAA$AAAA'); throw generic; }
  req.auditTenant = tenant.id;
  const user = await one('SELECT * FROM users WHERE tenant_id = ? AND email = ?', tenant.id, email);
  if (!user) { await securityEvent('tenant', 'login_unknown_user', tenant.id, req); throw generic; }
  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    await securityEvent('tenant', 'login_while_locked', tenant.id, req);
    throw new HttpError(423, `Account temporarily locked after repeated failures. Try again in ${LOCK_MIN} minutes.`);
  }
  if (!verifyPassword(password, user.password_hash)) {
    const f = user.failed_logins + 1;
    const lock = f >= LOCK_AFTER ? new Date(Date.now() + LOCK_MIN * 60_000).toISOString() : null;
    await run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', lock ? 0 : f, lock, user.id);
    await securityEvent('tenant', lock ? 'account_locked' : 'login_failed', tenant.id, req);
    throw generic;
  }
  if (user.status !== 'active') throw new HttpError(403, 'This user account is disabled');
  if (tenant.status !== 'active') throw new HttpError(423, 'This workspace is suspended. Contact your provider.');
  if (user.totp_secret) {
    if (!req.body.totp) return res.json({ mfaRequired: true });
    if (!verifyTotp(user.totp_secret, req.body.totp)) { await securityEvent('tenant', 'mfa_failed', tenant.id, req); throw new HttpError(401, 'Invalid authentication code'); }
  }
  await run('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login = ? WHERE id = ?', now(), user.id);
  req.actor = { type: 'user', id: user.id, label: user.email, tenantId: tenant.id };
  await audit(req, 'auth.login', 'user', user.id);
  await securityEvent('tenant', 'login_success', tenant.id, req);
  const token = signToken({ typ: 'user', sub: user.id, tid: tenant.id, tv: user.token_version }, config.sessionTtlMin);
  res.json({ token, mustChangePassword: !!user.must_change_pw });
}));

r.get('/me', requireTenant(), wrap(async (req, res) => {
  const t = req.tenant;
  const plan = config.plans[t.plan];
  res.json({
    user: req.actor.type === 'user'
      ? { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role, mfa: !!req.user.totp_secret, mustChangePassword: !!req.user.must_change_pw }
      : { id: req.actor.id, name: 'Provider Support (read-only)', email: req.actor.label, role: 'viewer', support: true },
    readOnly: req.actor.readOnly,
    tenant: { id: t.id, name: t.name, slug: t.slug, plan: t.plan, planLabel: plan?.label, currency: t.currency, aiEnabled: !!t.ai_enabled, aiMode: t.ai_mode, aiRedaction: !!t.ai_redaction, retentionDays: t.retention_days, industry: t.industry },
  });
}));

r.post('/logout-everywhere', requireTenant(), wrap(async (req, res) => {
  if (req.actor.readOnly) throw bad('Not available in support mode');
  await run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', req.user.id);
  await audit(req, 'auth.logout_all', 'user', req.user.id);
  res.json({ ok: true });
}));

r.post('/change-password', requireTenant(), wrap(async (req, res) => {
  if (req.actor.readOnly) throw bad('Not available in support mode');
  if (!verifyPassword(String(req.body.current || ''), req.user.password_hash)) throw bad('Current password is incorrect');
  const probs = passwordProblems(req.body.next);
  if (probs.length) throw bad(`New password needs ${probs.join(', ')}`);
  await run('UPDATE users SET password_hash = ?, must_change_pw = 0, token_version = token_version + 1 WHERE id = ?', hashPassword(req.body.next), req.user.id);
  await audit(req, 'auth.password_changed', 'user', req.user.id);
  const u = await one('SELECT token_version FROM users WHERE id = ?', req.user.id);
  res.json({ token: signToken({ typ: 'user', sub: req.user.id, tid: req.tenant.id, tv: u.token_version }, config.sessionTtlMin) });
}));

const pendingMfa = new Map();
r.post('/mfa/setup', requireTenant(), wrap(async (req, res) => {
  if (req.actor.readOnly) throw bad('Not available in support mode');
  const secret = newTotpSecret();
  pendingMfa.set(req.user.id, secret);
  const label = encodeURIComponent(`Aegis CRM:${req.user.email}`);
  res.json({ secret, otpauth: `otpauth://totp/${label}?secret=${secret}&issuer=Aegis%20CRM` });
}));
r.post('/mfa/enable', requireTenant(), wrap(async (req, res) => {
  const secret = pendingMfa.get(req.user?.id);
  if (!secret) throw bad('Start MFA setup first');
  if (!verifyTotp(secret, req.body.code)) throw bad('That code did not match. Check your authenticator app time.');
  await run('UPDATE users SET totp_secret = ? WHERE id = ?', secret, req.user.id);
  pendingMfa.delete(req.user.id);
  await audit(req, 'auth.mfa_enabled', 'user', req.user.id);
  res.json({ ok: true });
}));
r.post('/mfa/disable', requireTenant(), wrap(async (req, res) => {
  if (req.actor.readOnly) throw bad('Not available in support mode');
  if (!verifyPassword(String(req.body.password || ''), req.user.password_hash)) throw bad('Password is incorrect');
  await run('UPDATE users SET totp_secret = NULL WHERE id = ?', req.user.id);
  await audit(req, 'auth.mfa_disabled', 'user', req.user.id);
  res.json({ ok: true });
}));

export default r;
