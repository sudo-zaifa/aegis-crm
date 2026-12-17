import { one, run, now, scoped } from './db.js';
import { verifyToken, unwrapDek } from './crypto.js';

export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
export const bad = (m, d) => new HttpError(400, m, d);
export const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`);
export const forbidden = (m = 'You do not have permission to do that') => new HttpError(403, m);

export const wrap = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.then === 'function') r.catch(next);
  } catch (e) { next(e); }
};

export function errorHandler(err, req, res, _next) {
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', req.method, req.path, err);
  res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message, details: err.details });
}

export const clientIp = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';

// Tiny fixed-window rate limiter (per key).
const buckets = new Map();
export function rateLimit({ windowMs, max, key = (req) => clientIp(req), name = 'rl' }) {
  return (req, res, next) => {
    const k = `${name}:${key(req)}`;
    const t = Date.now();
    let b = buckets.get(k);
    if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(k, b); }
    b.n += 1;
    if (b.n > max) {
      res.setHeader('Retry-After', Math.ceil((b.reset - t) / 1000));
      return res.status(429).json({ error: 'Too many requests, slow down.' });
    }
    next();
  };
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k); }, 60_000).unref();

export async function audit(req, action, entity, entityId, meta) {
  const a = req.actor || {};
  await run(`INSERT INTO audit_logs (tenant_id, actor_type, actor_id, actor_label, action, entity, entity_id, ip, meta, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    a.tenantId || req.auditTenant || null, a.type || 'anonymous', a.id || null, a.label || null,
    action, entity || null, entityId || null, clientIp(req), meta ? JSON.stringify(meta) : null, now());
}

export async function securityEvent(realm, type, tenantId, req) {
  await run('INSERT INTO security_events (tenant_id, realm, type, ip, created_at) VALUES (?,?,?,?,?)', tenantId || null, realm, type, clientIp(req), now());
}

const ROLE_RANK = { viewer: 0, sales: 1, manager: 2, admin: 3, owner: 4 };
export const ROLES = Object.keys(ROLE_RANK);

// Authenticates a tenant user OR an approved provider support session (read-only).
export function requireTenant(minRole = 'viewer') {
  return wrap(async (req, _res, next) => {
    const tok = verifyToken((req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!tok || !['user', 'support'].includes(tok.typ)) return next(new HttpError(401, 'Please sign in'));
    const tenant = await one('SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL', tok.tid);
    if (!tenant) return next(new HttpError(401, 'Workspace not found'));
    if (tenant.status !== 'active') return next(new HttpError(423, 'This workspace is suspended. Contact your administrator.'));

    if (tok.typ === 'user') {
      const user = await one('SELECT * FROM users WHERE id = ? AND tenant_id = ?', tok.sub, tenant.id);
      if (!user || user.status !== 'active' || user.token_version !== tok.tv) return next(new HttpError(401, 'Session expired'));
      if ((ROLE_RANK[user.role] ?? -1) < ROLE_RANK[minRole]) return next(forbidden());
      req.actor = { type: 'user', id: user.id, label: user.email, tenantId: tenant.id, role: user.role, name: user.name, readOnly: false };
      req.user = user;
    } else {
      // Provider support session: only valid while the tenant-approved grant is live.
      const grant = await one(`SELECT * FROM support_access WHERE id = ? AND tenant_id = ? AND status = 'approved'`, tok.gid, tenant.id);
      if (!grant || new Date(grant.expires_at) < new Date()) return next(new HttpError(401, 'Support access has expired or was revoked'));
      if (minRole !== 'viewer' || !['GET', 'HEAD'].includes(req.method)) return next(forbidden('Provider support access is read-only'));
      req.actor = { type: 'provider_support', id: tok.sub, label: tok.lbl, tenantId: tenant.id, role: 'viewer', name: 'Provider Support', readOnly: true, grantId: grant.id };
      await audit(req, 'support.view', 'route', null, { path: req.path });
    }
    req.tenant = tenant;
    req.db = scoped(tenant.id);
    req.dek = unwrapDek(tenant.id, tenant.dek_wrapped);
    next();
  });
}

export function requireProvider() {
  return wrap(async (req, _res, next) => {
    const tok = verifyToken((req.headers.authorization || '').replace(/^Bearer /, ''));
    if (!tok || tok.typ !== 'provider') return next(new HttpError(401, 'Provider sign-in required'));
    const admin = await one('SELECT * FROM provider_admins WHERE id = ?', tok.sub);
    if (!admin || admin.token_version !== tok.tv) return next(new HttpError(401, 'Session expired'));
    req.actor = { type: 'provider', id: admin.id, label: admin.email, name: admin.name };
    req.admin = admin;
    next();
  });
}

export const roleAtLeast = (role, min) => (ROLE_RANK[role] ?? -1) >= ROLE_RANK[min];

export function str(v, { max = 500, required = false, name = 'field' } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${name} is required`);
    return null;
  }
  const s = String(v).trim();
  if (required && !s) throw bad(`${name} is required`);
  if (s.length > max) throw bad(`${name} is too long (max ${max})`);
  return s;
}
export function oneOf(v, list, name, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  if (!list.includes(v)) throw bad(`${name} must be one of: ${list.join(', ')}`);
  return v;
}
export function num(v, { min = -Infinity, max = Infinity, name = 'number' } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${name} must be a number between ${min} and ${max}`);
  return n;
}
export function date(v, name = 'date') {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw bad(`${name} is not a valid date`);
  return d.toISOString();
}
export const isEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e || '');
