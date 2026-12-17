// End-to-end security & privacy tests. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-test-'));
process.env.DATABASE_PATH = path.join(dir, 'test.db');
// Run the same suite against Postgres with: TEST_DATABASE_URL=postgres://… npm test
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.DATABASE_SCHEMA = process.env.TEST_DATABASE_SCHEMA || 'aegis_test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.MASTER_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.MAX_TENANTS = '6';
process.env.AI_PROVIDER = 'local';

const { createApp } = await import('../server/index.js');
const { seed, DEMO } = await import('../server/seed.js');
const { all, one, run, closeDb, dbInfo } = await import('../server/lib/db.js');
const { createRedactor } = await import('../server/ai/redact.js');

let server, base;
before(async () => {
  await seed({ reset: true });
  console.log(`# database: ${dbInfo().label}`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(method, p, { token, body } = {}) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const login = async (workspace, email, password = DEMO.tenantPassword) => (await call('POST', '/auth/login', { body: { workspace, email, password } })).body.token;
const plogin = async () => (await call('POST', '/provider/auth/login', { body: { email: DEMO.provider.email, password: DEMO.provider.password } })).body.token;

test('tenant isolation: a user cannot read or reference another workspace’s records', async () => {
  const a = await login('margalla', 'sara@margalla.demo');
  const b = await login('nimbus', 'owner@nimbus.demo');
  const nimbusContact = (await call('GET', '/contacts', { token: b })).body[0];
  const nimbusCompany = (await call('GET', '/companies', { token: b })).body[0];
  assert.equal((await call('GET', `/contacts/${nimbusContact.id}`, { token: a })).status, 404);
  assert.equal((await call('PATCH', `/contacts/${nimbusContact.id}`, { token: a, body: { title: 'pwned' } })).status, 404);
  assert.equal((await call('DELETE', `/contacts/${nimbusContact.id}`, { token: a })).status, 404);
  const r = await call('POST', '/contacts', { token: a, body: { first_name: 'X', company_id: nimbusCompany.id } });
  assert.equal(r.status, 400, 'cannot link to a company in another workspace');
  const list = (await call('GET', '/contacts', { token: a })).body;
  assert.ok(!list.some((c) => c.id === nimbusContact.id));
});

test('RBAC: viewers are read-only, sales cannot delete, only owners change privacy settings', async () => {
  const viewer = await login('margalla', 'viewer@margalla.demo');
  const sales = await login('margalla', 'hina@margalla.demo');
  assert.equal((await call('GET', '/contacts', { token: viewer })).status, 200);
  assert.equal((await call('POST', '/contacts', { token: viewer, body: { first_name: 'V' } })).status, 403);
  const c = (await call('POST', '/contacts', { token: sales, body: { first_name: 'Temp', email: 'temp@example.com' } })).body;
  assert.equal((await call('DELETE', `/contacts/${c.id}`, { token: sales })).status, 403);
  assert.equal((await call('PATCH', '/workspace/privacy', { token: sales, body: { ai_enabled: false } })).status, 403);
  assert.equal((await call('GET', '/workspace/audit', { token: sales })).status, 403);
});

test('encryption at rest: emails, phones and notes are not stored in plaintext', async () => {
  const t = await login('margalla', 'sara@margalla.demo');
  const c = (await call('POST', '/contacts', { token: t, body: { first_name: 'Cipher', email: 'cipher.test@secret.pk', phone: '+92 300 7654321' } })).body;
  await call('POST', '/activities', { token: t, body: { contact_id: c.id, type: 'note', body: 'Confidential pricing discussed: 12% discount' } });
  const row = await one('SELECT * FROM contacts WHERE id = ?', c.id);
  assert.ok(!JSON.stringify(row).includes('cipher.test@secret.pk'));
  assert.ok(!JSON.stringify(row).includes('7654321'));
  const act = await one('SELECT body_enc FROM activities WHERE contact_id = ?', c.id);
  assert.ok(act.body_enc.startsWith('v1:') && !act.body_enc.includes('discount'));
  const back = (await call('GET', `/contacts/${c.id}`, { token: t })).body;
  assert.equal(back.email, 'cipher.test@secret.pk');
  // exact-email search works through the blind index
  const hits = (await call('GET', `/contacts?q=${encodeURIComponent('CIPHER.test@secret.pk')}`, { token: t })).body;
  assert.equal(hits.length, 1);
});

test('provider console never returns tenant CRM content', async () => {
  const p = await plogin();
  const t = await login('margalla', 'sara@margalla.demo');
  const contacts = (await call('GET', '/contacts', { token: t })).body;
  const secrets = contacts.slice(0, 10).flatMap((c) => [c.email, c.phone, c.name]).filter((s) => s && s.length > 4);
  const tenants = (await call('GET', '/provider/tenants', { token: p })).body;
  const dumps = [JSON.stringify(tenants), JSON.stringify((await call('GET', '/provider/overview', { token: p })).body)];
  for (const tn of tenants) {
    const r = await call('GET', `/provider/tenants/${tn.id}`, { token: p });
    assert.equal(r.status, 200, `tenant detail failed: ${r.body.error}`);
    dumps.push(JSON.stringify(r.body));
  }
  for (const route of ['/provider/security', '/provider/data-policy']) assert.equal((await call('GET', route, { token: p })).status, 200, route);
  dumps.push(JSON.stringify((await call('GET', '/provider/audit', { token: p })).body));
  for (const s of secrets) for (const d of dumps) assert.ok(!d.includes(s), `provider response leaked ${s}`);
  // tenant tokens cannot use provider routes and vice versa
  assert.equal((await call('GET', '/provider/tenants', { token: t })).status, 401);
  assert.equal((await call('GET', '/contacts', { token: p })).status, 401);
});

test('support access: requires owner approval, is read-only, masked and audited', async () => {
  const p = await plogin();
  const owner = await login('nimbus', 'owner@nimbus.demo');
  const nimbus = (await call('GET', '/provider/tenants', { token: p })).body.find((x) => x.slug === 'nimbus');
  const req = await call('POST', `/provider/tenants/${nimbus.id}/support-access`, { token: p, body: { reason: 'Investigating ticket #77 about missing deals', duration_min: 30 } });
  assert.equal(req.status, 201);
  assert.equal((await call('POST', `/provider/support-access/${req.body.id}/session`, { token: p })).status, 403, 'no session before approval');
  assert.equal((await call('POST', `/workspace/support-access/${req.body.id}/approve`, { token: owner })).status, 200);
  const s = await call('POST', `/provider/support-access/${req.body.id}/session`, { token: p });
  assert.equal(s.status, 200);
  const list = await call('GET', '/contacts', { token: s.body.token });
  assert.equal(list.status, 200);
  assert.ok(list.body.every((c) => !c.email || c.email.includes('•')), 'emails masked in support mode');
  assert.equal((await call('POST', '/contacts', { token: s.body.token, body: { first_name: 'Z' } })).status, 403, 'support is read-only');
  const audit = (await call('GET', '/workspace/audit?actor_type=provider_support', { token: owner })).body;
  assert.ok(audit.some((a) => a.action === 'support.view'), 'client sees support page views');
  await call('POST', `/workspace/support-access/${req.body.id}/revoke`, { token: owner });
  assert.equal((await call('GET', '/contacts', { token: s.body.token })).status, 401, 'revocation is immediate');
});

test('brute force: account locks after 5 failed attempts', async () => {
  for (let i = 0; i < 5; i++) await call('POST', '/auth/login', { body: { workspace: 'indus', email: 'owner@indus.demo', password: 'wrong' } });
  const r = await call('POST', '/auth/login', { body: { workspace: 'indus', email: 'owner@indus.demo', password: DEMO.tenantPassword } });
  assert.equal(r.status, 423);
  await run('UPDATE users SET locked_until = NULL WHERE email = ?', 'owner@indus.demo');
});

test('suspended workspaces cannot sign in', async () => {
  const r = await call('POST', '/auth/login', { body: { workspace: 'saffron', email: 'owner@saffron.demo', password: DEMO.tenantPassword } });
  assert.equal(r.status, 423);
});

test('AI redaction masks PII and known entities, then restores them', () => {
  const red = createRedactor([{ type: 'PERSON', value: 'Ayesha Khan' }, { type: 'COMPANY', value: 'Potohar Textiles' }]);
  const input = 'Call Ayesha Khan at Potohar Textiles on +92 300 1234567 or ayesha@potohar.pk. CNIC 35202-1234567-1, card 4111 1111 1111 1111, server 10.0.0.12';
  const out = red.redact(input);
  for (const leak of ['Ayesha', 'Potohar', '1234567', 'ayesha@', '35202', '4111', '10.0.0.12']) assert.ok(!out.includes(leak), `leaked ${leak}: ${out}`);
  assert.equal(red.restore(out), input);
  const red2 = createRedactor([{ type: 'PERSON', value: 'Khan' }]);
  assert.ok(!red2.redact('Spoke with Ayesha Khan today').includes('Ayesha'), 'adjacent unknown first name absorbed');
});

test('AI features work end to end on the local engine', async () => {
  const t = await login('margalla', 'sara@margalla.demo');
  const s = (await call('POST', '/ai/summarize', { token: t, body: { text: 'Great meeting with the CFO. They approved the budget. Action: send the contract by Friday. We need to schedule the site survey next week. Concern about delivery delay.' } })).body;
  assert.ok(s.summary.length > 10);
  assert.ok(s.action_items.length >= 2);
  assert.equal(s._ai.egress, false);
  const q = (await call('POST', '/ai/copilot', { token: t, body: { question: 'Which deals are at risk?' } })).body;
  assert.match(q.answer, /at risk/i);
  const e = (await call('POST', '/ai/draft-email', { token: t, body: { purpose: 'follow_up' } })).body;
  assert.ok(e.subject && e.body);
  const n = (await call('POST', '/ai/search', { token: t, body: { q: 'deals over 5m in negotiation' } })).body;
  assert.equal(n.entity, 'deals');
  assert.ok(n.results.every((d) => d.stage === 'negotiation' && d.amount >= 5e6));
});

test('AI can be switched off per workspace by the owner', async () => {
  const t = await login('nimbus', 'owner@nimbus.demo');
  await call('PATCH', '/workspace/privacy', { token: t, body: { ai_enabled: false } });
  assert.equal((await call('POST', '/ai/copilot', { token: t, body: { question: 'hi' } })).status, 403);
  await call('PATCH', '/workspace/privacy', { token: t, body: { ai_enabled: true } });
});

test('right to erasure removes the contact and their notes, keeps an evidence record', async () => {
  const t = await login('margalla', 'sara@margalla.demo');
  const c = (await call('POST', '/contacts', { token: t, body: { first_name: 'Erase', last_name: 'Me', email: 'erase.me@x.pk' } })).body;
  await call('POST', '/activities', { token: t, body: { contact_id: c.id, body: 'private note' } });
  assert.equal((await call('POST', `/workspace/dsr/erase/${c.id}`, { token: t })).status, 200);
  assert.equal((await one('SELECT COUNT(*) n FROM contacts WHERE id = ?', c.id)).n, 0);
  assert.equal((await one('SELECT COUNT(*) n FROM activities WHERE contact_id = ?', c.id)).n, 0);
  const reqs = (await call('GET', '/workspace/privacy-requests', { token: t })).body;
  assert.ok(reqs.some((r) => r.subject_label === 'Erase M. (erased)'));
});

test('provisioning respects the tenant cap, and deletion crypto-shreds', async () => {
  const p = await plogin();
  const mk = (i) => call('POST', '/provider/tenants', { token: p, body: { name: `Cap Test ${i}`, slug: `cap-test-${i}`, owner_name: 'Owner', owner_email: `o${i}@cap.test` } });
  const first = await mk(1); assert.equal(first.status, 201);
  const second = await mk(2); assert.equal(second.status, 201);
  assert.equal((await mk(3)).status, 400, 'MAX_TENANTS=6 reached');
  const tok = await login('cap-test-1', 'o1@cap.test', first.body.owner.temporaryPassword);
  assert.ok(tok);
  assert.equal((await call('DELETE', `/provider/tenants/${first.body.id}`, { token: p, body: { confirm: 'wrong' } })).status, 400);
  assert.equal((await call('DELETE', `/provider/tenants/${first.body.id}`, { token: p, body: { confirm: 'cap-test-1' } })).status, 200);
  const row = await one('SELECT dek_wrapped, deleted_at FROM tenants WHERE id = ?', first.body.id);
  assert.equal(row.dek_wrapped, null);
  assert.ok(row.deleted_at);
  assert.equal((await all('SELECT * FROM users WHERE tenant_id = ?', first.body.id)).length, 0);
  assert.equal((await call('GET', '/contacts', { token: tok })).status, 401);
});

test('partial updates only change the fields sent (pipeline drag, contact status)', async () => {
  const t = await login('margalla', 'sara@margalla.demo');
  const deal = (await call('GET', '/deals', { token: t })).body.find((d) => !['won', 'lost'].includes(d.stage));
  const moved = await call('PATCH', `/deals/${deal.id}`, { token: t, body: { stage: 'negotiation' } });
  assert.equal(moved.status, 200, moved.body.error);
  assert.equal(moved.body.title, deal.title);
  const c = (await call('POST', '/contacts', { token: t, body: { first_name: 'Partial', last_name: 'Update', title: 'CFO', email: 'partial.update@x.pk' } })).body;
  const r = await call('PATCH', `/contacts/${c.id}`, { token: t, body: { status: 'customer' } });
  assert.equal(r.status, 200, r.body.error);
  assert.deepEqual([r.body.first_name, r.body.last_name, r.body.title, r.body.email, r.body.status], ['Partial', 'Update', 'CFO', 'partial.update@x.pk', 'customer']);
  assert.equal((await call('GET', '/tasks', { token: t })).status, 200);
  assert.equal((await call('GET', '/provider/audit', { token: await plogin() })).status, 200);
});
