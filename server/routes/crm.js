import { Router } from 'express';
import { id, now } from '../lib/db.js';
import { encField, decField, blindIndex } from '../lib/crypto.js';
import { config } from '../lib/config.js';
import { wrap, bad, notFound, HttpError, audit, requireTenant, str, oneOf, num, date, isEmail } from '../lib/http.js';
import { serializeContact, serializeActivity, serializeDeal, rescoreContact, reassessDeal, buildSnapshot } from '../lib/insights.js';
import { sentiment, STAGES } from '../ai/local.js';

const r = Router();
const READ = requireTenant('viewer');
const WRITE = requireTenant('sales');
const DELETE = requireTenant('manager');

const CONTACT_STATUS = ['lead', 'prospect', 'customer', 'churned'];
const ACT_TYPES = ['note', 'call', 'email', 'meeting'];
const PRIORITIES = ['low', 'medium', 'high'];

const companyMap = async (db) => new Map((await db.list('companies')).map((c) => [c.id, c]));
const masked = (req) => !!req.actor.readOnly;

async function ownerCheck(req, ownerId) {
  if (ownerId && !await req.db.get('users', ownerId)) throw bad('Owner must be a member of this workspace');
}
async function refCheck(req, table, rowId, label) {
  if (rowId && !await req.db.get(table, rowId)) throw bad(`${label} not found in this workspace`);
}

// ---------------- Dashboard ----------------
r.get('/dashboard', READ, wrap(async (req, res) => {
  const snap = await buildSnapshot(req.db, req.dek, req.tenant);
  const recent = await req.db.list('activities', '', [], 'ORDER BY occurred_at DESC LIMIT 8');
  const contacts = new Map((await req.db.list('contacts')).map((c) => [c.id, `${c.first_name} ${c.last_name || ''}`.trim()]));
  snap.recent = recent.map((a) => ({ ...serializeActivity(a, req.dek, { masked: masked(req) }), contact: contacts.get(a.contact_id) || null, body: undefined }));
  res.json(snap);
}));

// ---------------- Companies ----------------
function companyInput(b, partial = false) {
  const o = {
    name: str(b.name, { required: !partial, name: 'Company name', max: 160 }),
    domain: str(b.domain, { max: 160 }), industry: str(b.industry, { max: 80 }),
    size: str(b.size, { max: 40 }), city: str(b.city, { max: 80 }), owner_id: str(b.owner_id, { max: 40 }),
  };
  if (partial) for (const k of Object.keys(o)) if (b[k] === undefined) delete o[k];
  return o;
}

r.get('/companies', READ, wrap(async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const rows = q ? await req.db.list('companies', '(LOWER(name) LIKE LOWER(?) OR LOWER(domain) LIKE LOWER(?))', [`%${q}%`, `%${q}%`], 'ORDER BY name') : await req.db.list('companies', '', [], 'ORDER BY name');
  const counts = await req.db.query('SELECT company_id, COUNT(*) n FROM contacts WHERE tenant_id = ? GROUP BY company_id');
  const dealSum = await req.db.query("SELECT company_id, SUM(amount) v FROM deals WHERE tenant_id = ? AND stage NOT IN ('lost') GROUP BY company_id");
  const cn = new Map(counts.map((x) => [x.company_id, x.n])), dv = new Map(dealSum.map((x) => [x.company_id, x.v]));
  res.json(rows.map((c) => ({ ...c, tenant_id: undefined, contacts: cn.get(c.id) || 0, pipeline: dv.get(c.id) || 0 })));
}));
r.post('/companies', WRITE, wrap(async (req, res) => {
  const o = companyInput(req.body); await ownerCheck(req, o.owner_id);
  const row = await req.db.insert('companies', { id: id('co'), ...o, owner_id: o.owner_id || req.user.id, created_at: now(), updated_at: now() });
  await audit(req, 'company.create', 'company', row.id);
  res.status(201).json({ ...row, tenant_id: undefined });
}));
r.get('/companies/:id', READ, wrap(async (req, res) => {
  const c = await req.db.get('companies', req.params.id); if (!c) throw notFound('Company');
  const cos = await companyMap(req.db);
  const contacts = (await req.db.list('contacts', 'company_id = ?', [c.id])).map((x) => serializeContact(x, req.dek, { masked: masked(req), companies: cos }));
  const deals = (await req.db.list('deals', 'company_id = ?', [c.id], 'ORDER BY updated_at DESC')).map((d) => serializeDeal(d));
  res.json({ ...c, tenant_id: undefined, contacts, deals });
}));
r.patch('/companies/:id', WRITE, wrap(async (req, res) => {
  if (!await req.db.get('companies', req.params.id)) throw notFound('Company');
  const o = companyInput(req.body, true); await ownerCheck(req, o.owner_id);
  await req.db.update('companies', req.params.id, { ...o, updated_at: now() });
  await audit(req, 'company.update', 'company', req.params.id, { fields: Object.keys(o) });
  res.json({ ok: true });
}));
r.delete('/companies/:id', DELETE, wrap(async (req, res) => {
  if (!await req.db.remove('companies', req.params.id)) throw notFound('Company');
  for (const c of await req.db.list('contacts', 'company_id = ?', [req.params.id])) await req.db.update('contacts', c.id, { company_id: null });
  await audit(req, 'company.delete', 'company', req.params.id);
  res.json({ ok: true });
}));

// ---------------- Contacts ----------------
async function contactInput(req, b, partial = false) {
  const o = {
    first_name: str(b.first_name, { required: !partial, name: 'First name', max: 80 }),
    last_name: str(b.last_name, { max: 80 }), title: str(b.title, { max: 120 }),
    status: oneOf(b.status, CONTACT_STATUS, 'status', partial ? undefined : 'lead'),
    source: str(b.source, { max: 60 }), company_id: str(b.company_id, { max: 40 }), owner_id: str(b.owner_id, { max: 40 }),
  };
  if (b.tags !== undefined) o.tags = JSON.stringify((Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map((t) => String(t).trim()).filter(Boolean).slice(0, 12));
  if (b.email !== undefined) {
    const e = str(b.email, { max: 200 });
    if (e && !isEmail(e)) throw bad('Email address looks invalid');
    o.email_enc = encField(req.dek, e?.toLowerCase()); o.email_bidx = blindIndex(req.dek, e);
  }
  if (b.phone !== undefined) {
    const p = str(b.phone, { max: 40 });
    if (p && !/^[+\d][\d\s()-]{6,}$/.test(p)) throw bad('Phone number looks invalid');
    o.phone_enc = encField(req.dek, p);
  }
  if (b.consent_marketing !== undefined) { o.consent_marketing = b.consent_marketing ? 1 : 0; o.consent_at = now(); }
  // Partial update: only touch fields the caller actually sent.
  if (partial) for (const k of ['first_name', 'last_name', 'title', 'status', 'source', 'company_id', 'owner_id']) if (b[k] === undefined) delete o[k];
  if (partial && b.first_name !== undefined && !o.first_name) throw bad('First name is required');
  await refCheck(req, 'companies', o.company_id, 'Company'); await ownerCheck(req, o.owner_id);
  return o;
}

r.get('/contacts', READ, wrap(async (req, res) => {
  const where = [], params = [];
  if (req.query.status) { where.push('status = ?'); params.push(String(req.query.status)); }
  if (req.query.company_id) { where.push('company_id = ?'); params.push(String(req.query.company_id)); }
  if (req.query.owner === 'me' && req.user) { where.push('owner_id = ?'); params.push(req.user.id); }
  const q = (req.query.q || '').toString().trim();
  if (q) {
    if (q.includes('@')) { where.push('email_bidx = ?'); params.push(blindIndex(req.dek, q)); }
    else { where.push("(LOWER(first_name || ' ' || COALESCE(last_name,'')) LIKE LOWER(?) OR LOWER(title) LIKE LOWER(?) OR LOWER(tags) LIKE LOWER(?))"); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  }
  const sort = { score: 'lead_score DESC NULLS LAST', recent: 'updated_at DESC', name: 'first_name, last_name', stale: 'last_contacted_at ASC NULLS FIRST' }[req.query.sort] || 'updated_at DESC';
  const cos = await companyMap(req.db);
  res.json((await req.db.list('contacts', where.join(' AND '), params, `ORDER BY ${sort} LIMIT 500`)).map((c) => serializeContact(c, req.dek, { masked: masked(req), companies: cos })));
}));

r.post('/contacts', WRITE, wrap(async (req, res) => {
  const plan = config.plans[req.tenant.plan];
  if (await req.db.count('contacts') >= plan.contacts) throw new HttpError(402, `Contact limit (${plan.contacts}) reached for the ${plan.label} plan`);
  const o = await contactInput(req, req.body);
  if (o.email_bidx && await req.db.count('contacts', 'email_bidx = ?', [o.email_bidx])) throw bad('A contact with this email already exists');
  const row = await req.db.insert('contacts', { id: id('ct'), tags: '[]', ...o, owner_id: o.owner_id || req.user.id, created_at: now(), updated_at: now() });
  await rescoreContact(req.db, req.dek, row.id);
  await audit(req, 'contact.create', 'contact', row.id);
  res.status(201).json(serializeContact(await req.db.get('contacts', row.id), req.dek, { companies: await companyMap(req.db) }));
}));

r.get('/contacts/:id', READ, wrap(async (req, res) => {
  const c = await req.db.get('contacts', req.params.id); if (!c) throw notFound('Contact');
  const m = masked(req), cos = await companyMap(req.db);
  const acts = (await req.db.list('activities', 'contact_id = ?', [c.id], 'ORDER BY occurred_at DESC LIMIT 100')).map((a) => serializeActivity(a, req.dek, { masked: m }));
  const deals = (await req.db.list('deals', 'contact_id = ?', [c.id], 'ORDER BY updated_at DESC')).map((d) => serializeDeal(d, { companies: cos }));
  const tasks = await req.db.list('tasks', 'contact_id = ?', [c.id], "ORDER BY status = 'done', due_date");
  if (!m) await audit(req, 'contact.view', 'contact', c.id);
  res.json({ ...serializeContact(c, req.dek, { masked: m, companies: cos }), activities: acts, deals, tasks });
}));

r.patch('/contacts/:id', WRITE, wrap(async (req, res) => {
  if (!await req.db.get('contacts', req.params.id)) throw notFound('Contact');
  const o = await contactInput(req, req.body, true);
  if (o.email_bidx && await req.db.count('contacts', 'email_bidx = ? AND id != ?', [o.email_bidx, req.params.id])) throw bad('Another contact already uses this email');
  await req.db.update('contacts', req.params.id, { ...o, updated_at: now() });
  await rescoreContact(req.db, req.dek, req.params.id);
  await audit(req, 'contact.update', 'contact', req.params.id, { fields: Object.keys(o).map((k) => k.replace(/_enc|_bidx/, '')) });
  res.json(serializeContact(await req.db.get('contacts', req.params.id), req.dek, { companies: await companyMap(req.db) }));
}));

r.delete('/contacts/:id', DELETE, wrap(async (req, res) => {
  if (!await req.db.remove('contacts', req.params.id)) throw notFound('Contact');
  for (const a of await req.db.list('activities', 'contact_id = ?', [req.params.id])) await req.db.remove('activities', a.id);
  for (const d of await req.db.list('deals', 'contact_id = ?', [req.params.id])) await req.db.update('deals', d.id, { contact_id: null });
  for (const t of await req.db.list('tasks', 'contact_id = ?', [req.params.id])) await req.db.update('tasks', t.id, { contact_id: null });
  await audit(req, 'contact.delete', 'contact', req.params.id);
  res.json({ ok: true });
}));

// ---------------- Deals ----------------
async function dealInput(req, b, partial = false) {
  const o = {
    title: b.title !== undefined || !partial ? str(b.title, { required: true, name: 'Deal title', max: 160 }) : undefined,
    amount: num(b.amount, { min: 0, max: 1e12, name: 'Amount' }) ?? (partial ? undefined : 0),
    stage: oneOf(b.stage, STAGES, 'stage', partial ? undefined : 'qualification'),
    close_date: b.close_date !== undefined ? date(b.close_date, 'Close date') : undefined,
    contact_id: b.contact_id !== undefined ? str(b.contact_id, { max: 40 }) : undefined,
    company_id: b.company_id !== undefined ? str(b.company_id, { max: 40 }) : undefined,
    owner_id: b.owner_id !== undefined ? str(b.owner_id, { max: 40 }) : undefined,
  };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  await refCheck(req, 'contacts', o.contact_id, 'Contact'); await refCheck(req, 'companies', o.company_id, 'Company'); await ownerCheck(req, o.owner_id);
  return o;
}

r.get('/deals', READ, wrap(async (req, res) => {
  const where = [], params = [];
  if (req.query.stage) { where.push('stage = ?'); params.push(String(req.query.stage)); }
  if (req.query.owner === 'me' && req.user) { where.push('owner_id = ?'); params.push(req.user.id); }
  const cos = await companyMap(req.db);
  const contacts = new Map((await req.db.list('contacts')).map((c) => [c.id, `${c.first_name} ${c.last_name || ''}`.trim()]));
  res.json((await req.db.list('deals', where.join(' AND '), params, 'ORDER BY amount DESC')).map((d) => serializeDeal(d, { contacts, companies: cos })));
}));

r.post('/deals', WRITE, wrap(async (req, res) => {
  const o = await dealInput(req, req.body);
  if (!o.company_id && o.contact_id) o.company_id = (await req.db.get('contacts', o.contact_id))?.company_id || null;
  const row = await req.db.insert('deals', { id: id('dl'), ...o, owner_id: o.owner_id || req.user.id, created_at: now(), updated_at: now(), closed_at: ['won', 'lost'].includes(o.stage) ? now() : null });
  await reassessDeal(req.db, req.dek, row.id);
  if (o.contact_id) await rescoreContact(req.db, req.dek, o.contact_id);
  await audit(req, 'deal.create', 'deal', row.id, { amount: o.amount, stage: o.stage });
  res.status(201).json(serializeDeal(await req.db.get('deals', row.id)));
}));

r.get('/deals/:id', READ, wrap(async (req, res) => {
  const d = await req.db.get('deals', req.params.id); if (!d) throw notFound('Deal');
  const cos = await companyMap(req.db);
  const contact = d.contact_id ? await req.db.get('contacts', d.contact_id) : null;
  const acts = (await req.db.query('SELECT * FROM activities WHERE tenant_id = ? AND (deal_id = ? OR contact_id = ?) ORDER BY occurred_at DESC LIMIT 50', d.id, d.contact_id || '__none__'))
    .map((a) => serializeActivity(a, req.dek, { masked: masked(req) }));
  const tasks = await req.db.list('tasks', 'deal_id = ?', [d.id], "ORDER BY status = 'done', due_date");
  res.json({ ...serializeDeal(d, { companies: cos }), contact: contact ? serializeContact(contact, req.dek, { masked: masked(req), companies: cos }) : null, activities: acts, tasks });
}));

r.patch('/deals/:id', WRITE, wrap(async (req, res) => {
  const d = await req.db.get('deals', req.params.id); if (!d) throw notFound('Deal');
  const o = await dealInput(req, req.body, true);
  if (o.stage && o.stage !== d.stage) o.closed_at = ['won', 'lost'].includes(o.stage) ? now() : null;
  await req.db.update('deals', d.id, { ...o, updated_at: now() });
  const a = await reassessDeal(req.db, req.dek, d.id);
  if (d.contact_id) {
    await rescoreContact(req.db, req.dek, d.contact_id);
    if (o.stage === 'won') await req.db.update('contacts', d.contact_id, { status: 'customer' });
  }
  await audit(req, o.stage && o.stage !== d.stage ? 'deal.stage_change' : 'deal.update', 'deal', d.id, o.stage ? { from: d.stage, to: o.stage } : { fields: Object.keys(o) });
  res.json({ ...serializeDeal(await req.db.get('deals', d.id)), assessment: a });
}));

r.delete('/deals/:id', DELETE, wrap(async (req, res) => {
  if (!await req.db.remove('deals', req.params.id)) throw notFound('Deal');
  await audit(req, 'deal.delete', 'deal', req.params.id);
  res.json({ ok: true });
}));

// ---------------- Activities ----------------
r.post('/activities', WRITE, wrap(async (req, res) => {
  const b = req.body;
  const type = oneOf(b.type, ACT_TYPES, 'type', 'note');
  const subject = str(b.subject, { max: 200 }) || type.charAt(0).toUpperCase() + type.slice(1);
  const body = str(b.body, { max: 20000 }) || '';
  const contact_id = str(b.contact_id, { max: 40 }), deal_id = str(b.deal_id, { max: 40 });
  await refCheck(req, 'contacts', contact_id, 'Contact'); await refCheck(req, 'deals', deal_id, 'Deal');
  if (!contact_id && !deal_id) throw bad('Attach the activity to a contact or a deal');
  const occurred_at = date(b.occurred_at) || now();
  const s = sentiment(`${subject}. ${body}`);
  const row = await req.db.insert('activities', { id: id('ac'), type, subject, body_enc: encField(req.dek, body), contact_id, deal_id, sentiment: s, user_id: req.user.id, occurred_at, created_at: now() });
  const cId = contact_id || (deal_id && (await req.db.get('deals', deal_id))?.contact_id);
  if (cId) {
    const c = await req.db.get('contacts', cId);
    if (!c.last_contacted_at || c.last_contacted_at < occurred_at) await req.db.update('contacts', cId, { last_contacted_at: occurred_at, updated_at: now() });
    await rescoreContact(req.db, req.dek, cId);
  }
  const dealIds = new Set([deal_id, ...(await req.db.list('deals', "contact_id = ? AND stage NOT IN ('won','lost')", [cId || '__none__'])).map((d) => d.id)].filter(Boolean));
  for (const dId of dealIds) await reassessDeal(req.db, req.dek, dId);
  await audit(req, 'activity.create', 'activity', row.id, { type });
  res.status(201).json(serializeActivity(await req.db.get('activities', row.id), req.dek));
}));
r.delete('/activities/:id', DELETE, wrap(async (req, res) => {
  if (!await req.db.remove('activities', req.params.id)) throw notFound('Activity');
  await audit(req, 'activity.delete', 'activity', req.params.id);
  res.json({ ok: true });
}));

// ---------------- Tasks ----------------
r.get('/tasks', READ, wrap(async (req, res) => {
  const where = [], params = [];
  if (req.query.status) { where.push('status = ?'); params.push(String(req.query.status)); }
  if (req.query.mine && req.user) { where.push('assignee_id = ?'); params.push(req.user.id); }
  const contacts = new Map((await req.db.list('contacts')).map((c) => [c.id, `${c.first_name} ${c.last_name || ''}`.trim()]));
  const deals = new Map((await req.db.list('deals')).map((d) => [d.id, d.title]));
  res.json((await req.db.list('tasks', where.join(' AND '), params, "ORDER BY status = 'done', due_date IS NULL, due_date LIMIT 500"))
    .map((t) => ({ ...t, tenant_id: undefined, contact: contacts.get(t.contact_id) || null, deal: deals.get(t.deal_id) || null })));
}));
r.post('/tasks', WRITE, wrap(async (req, res) => {
  const b = req.body;
  const o = {
    title: str(b.title, { required: true, name: 'Task title', max: 200 }), due_date: date(b.due_date, 'Due date'),
    priority: oneOf(b.priority, PRIORITIES, 'priority', 'medium'), contact_id: str(b.contact_id, { max: 40 }),
    deal_id: str(b.deal_id, { max: 40 }), assignee_id: str(b.assignee_id, { max: 40 }) || req.user.id,
    source: oneOf(b.source, ['manual', 'ai'], 'source', 'manual'),
  };
  await refCheck(req, 'contacts', o.contact_id, 'Contact'); await refCheck(req, 'deals', o.deal_id, 'Deal'); await ownerCheck(req, o.assignee_id);
  const row = await req.db.insert('tasks', { id: id('tk'), ...o, status: 'open', created_at: now() });
  if (o.deal_id) await reassessDeal(req.db, req.dek, o.deal_id);
  await audit(req, 'task.create', 'task', row.id, { source: o.source });
  res.status(201).json({ ...row, tenant_id: undefined });
}));
r.patch('/tasks/:id', WRITE, wrap(async (req, res) => {
  const t = await req.db.get('tasks', req.params.id); if (!t) throw notFound('Task');
  const b = req.body, o = {};
  if (b.title !== undefined) o.title = str(b.title, { required: true, name: 'Task title', max: 200 });
  if (b.status !== undefined) o.status = oneOf(b.status, ['open', 'done'], 'status');
  if (b.priority !== undefined) o.priority = oneOf(b.priority, PRIORITIES, 'priority');
  if (b.due_date !== undefined) o.due_date = date(b.due_date, 'Due date');
  await req.db.update('tasks', t.id, o);
  if (t.deal_id) await reassessDeal(req.db, req.dek, t.deal_id);
  await audit(req, 'task.update', 'task', t.id, o.status ? { status: o.status } : undefined);
  res.json({ ok: true });
}));
r.delete('/tasks/:id', WRITE, wrap(async (req, res) => {
  if (!await req.db.remove('tasks', req.params.id)) throw notFound('Task');
  await audit(req, 'task.delete', 'task', req.params.id);
  res.json({ ok: true });
}));

export default r;
