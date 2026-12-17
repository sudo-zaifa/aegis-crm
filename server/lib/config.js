import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

// Minimal .env loader (no dependency). Existing env vars win.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const isProd = process.env.NODE_ENV === 'production';

function secret(name, bytes = 32) {
  const v = process.env[name];
  if (v) return v;
  if (isProd) throw new Error(`${name} must be set in production`);
  // Dev fallback: stable per-checkout secret stored in data dir so sessions survive restarts.
  const dir = path.join(ROOT, 'data');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `.${name.toLowerCase()}`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(bytes).toString('base64'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}

export const config = {
  root: ROOT,
  isProd,
  port: Number(process.env.PORT || 8080),
  dbPath: process.env.DATABASE_PATH || path.join(ROOT, 'data', 'aegis.db'),
  // Set DATABASE_URL to a postgres:// URL (Supabase, Neon, Railway, RDS…) to use PostgreSQL.
  databaseUrl: /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL || '') ? process.env.DATABASE_URL : '',
  dbSchema: process.env.DATABASE_SCHEMA || 'aegis',
  dbSsl: (process.env.DATABASE_SSL || (/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '') ? 'off' : 'require')).toLowerCase(),
  dbSslCa: process.env.DATABASE_SSL_CA || '',
  dbPoolMax: Number(process.env.DATABASE_POOL_MAX || 10),
  jwtSecret: secret('JWT_SECRET'),
  // Master key-encryption key (KEK). Wraps each tenant's data-encryption key (DEK).
  masterKey: (() => {
    const raw = secret('MASTER_KEY');
    const b = Buffer.from(raw, 'base64');
    // Accept a 32-byte base64 key, or derive one from any high-entropy secret string.
    return b.length === 32 ? b : crypto.createHash('sha256').update(raw).digest();
  })(),
  maxTenants: Number(process.env.MAX_TENANTS || 100),
  sessionTtlMin: Number(process.env.SESSION_TTL_MIN || 480),
  supportAccessMaxMin: Number(process.env.SUPPORT_ACCESS_MAX_MIN || 120),
  ai: {
    provider: process.env.AI_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'local'),
    anthropicKey: process.env.ANTHROPIC_API_KEY || '',
    openaiKey: process.env.OPENAI_API_KEY || '',
    openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    model: process.env.AI_MODEL || '',
  },
  plans: {
    starter: { label: 'Starter', seats: 5, contacts: 2000, aiCredits: 500, priceUsd: 29 },
    growth: { label: 'Growth', seats: 20, contacts: 20000, aiCredits: 5000, priceUsd: 99 },
    enterprise: { label: 'Enterprise', seats: 100, contacts: 200000, aiCredits: 50000, priceUsd: 399 },
  },
};
