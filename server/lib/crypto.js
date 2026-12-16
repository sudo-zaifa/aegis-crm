// Envelope encryption: every tenant gets its own random 256-bit data-encryption key (DEK).
// DEKs are stored wrapped (AES-256-GCM) by the platform master key. Deleting a tenant's
// wrapped DEK "crypto-shreds" every encrypted field it owns, including any backups.
import crypto from 'node:crypto';
import { config } from './config.js';

const ALG = 'aes-256-gcm';

function seal(key, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv(ALG, key, iv);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

function open(key, blob) {
  const raw = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv(ALG, key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
}

export function newWrappedDek() {
  return seal(config.masterKey, crypto.randomBytes(32));
}

const dekCache = new Map();
export function unwrapDek(tenantId, wrapped) {
  const hit = dekCache.get(tenantId);
  if (hit && hit.wrapped === wrapped) return hit.key;
  const key = open(config.masterKey, wrapped);
  dekCache.set(tenantId, { wrapped, key });
  return key;
}
export function forgetDek(tenantId) { dekCache.delete(tenantId); }

export function encField(dek, value) {
  if (value === null || value === undefined || value === '') return null;
  return 'v1:' + seal(dek, Buffer.from(String(value), 'utf8'));
}

export function decField(dek, value) {
  if (!value) return '';
  if (!value.startsWith('v1:')) return value;
  try { return open(dek, value.slice(3)).toString('utf8'); } catch { return '[unreadable]'; }
}

// Blind index: deterministic keyed hash so we can look up / dedupe encrypted emails
// without storing them in plaintext.
export function blindIndex(dek, value) {
  if (!value) return null;
  return crypto.createHmac('sha256', dek).update(String(value).trim().toLowerCase()).digest('base64url').slice(0, 32);
}

// Password hashing (scrypt, per-user salt, constant-time compare).
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [, s, h] = stored.split('$');
  const hash = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const exp = Buffer.from(h, 'base64');
  return exp.length === hash.length && crypto.timingSafeEqual(exp, hash);
}

export function passwordProblems(pw) {
  const p = [];
  if (!pw || pw.length < 10) p.push('at least 10 characters');
  if (!/[A-Z]/.test(pw || '')) p.push('an uppercase letter');
  if (!/[a-z]/.test(pw || '')) p.push('a lowercase letter');
  if (!/[0-9]/.test(pw || '')) p.push('a number');
  return p;
}

// Compact HS256 JWT (no dependency).
const b64u = (b) => Buffer.from(b).toString('base64url');
export function signToken(payload, ttlMin) {
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + ttlMin * 60, jti: crypto.randomUUID() };
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const pl = b64u(JSON.stringify(body));
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`${head}.${pl}`).digest('base64url');
  return `${head}.${pl}.${sig}`;
}
export function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== sig.length || !crypto.timingSafeEqual(given, sig)) return null;
  try {
    const body = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch { return null; }
}

// RFC 6238 TOTP (for optional MFA).
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  const bytes = crypto.randomBytes(20);
  let bits = '', out = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const ch of s.replace(/=+$/, '').toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totp(secret, t = Date.now()) {
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(ctr).digest();
  const o = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}
export function verifyTotp(secret, code) {
  if (!secret || !/^\d{6}$/.test(String(code || ''))) return false;
  return [-30000, 0, 30000].some((d) => totp(secret, Date.now() + d) === String(code));
}
