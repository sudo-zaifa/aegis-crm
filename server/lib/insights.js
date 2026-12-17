// Shared CRM read-models: decryption/serialisation and AI insight refresh.
import { decField } from './crypto.js';
import { scoreLead, assessDeal } from '../ai/local.js';

const DAY = 86_400_000;

export function maskEmail(e) {
  if (!e || !e.includes('@')) return e ? '•••' : '';
  const [u, d] = e.split('@');
  return `${u[0]}•••@${d}`;
}
export const maskPhone = (p) => (p ? p.replace(/\d(?=\d{2})/g, '•') : '');

export function serializeContact(c, dek, { masked = false, companies } = {}) {
  const email = decField(dek, c.email_enc);
  const phone = decField(dek, c.phone_enc);
  return {
    id: c.id, first_name: c.first_name, last_name: c.last_name || '', name: `${c.first_name} ${c.last_name || ''}`.trim(),
    email: masked ? maskEmail(email) : email, phone: masked ? maskPhone(phone) : phone,
    title: c.title || '', status: c.status, source: c.source || '', owner_id: c.owner_id, company_id: c.company_id,
    company: companies?.get(c.company_id)?.name || null,
    tags: JSON.parse(c.tags || '[]'), lead_score: c.lead_score, score_reasons: c.score_reasons ? JSON.parse(c.score_reasons) : [],
    consent_marketing: !!c.consent_marketing, consent_at: c.consent_at, last_contacted_at: c.last_contacted_at,
    created_at: c.created_at, updated_at: c.updated_at,
  };
}

export function serializeActivity(a, dek, { masked = false } = {}) {
  return {
    id: a.id, type: a.type, subject: a.subject, body: masked ? '[hidden in support mode]' : decField(dek, a.body_enc),
    contact_id: a.contact_id, deal_id: a.deal_id, sentiment: a.sentiment, user_id: a.user_id, occurred_at: a.occurred_at,
  };
}

export function serializeDeal(d, { contacts, companies } = {}) {
  return {
    ...d, tenant_id: undefined,
    contact: contacts?.get(d.contact_id) || null, company: companies?.get(d.company_id)?.name || null,
    ai_risk: d.ai_risk ? JSON.parse(d.ai_risk) : null,
  };
}

export async function rescoreContact(db, dek, contactId) {
  const c = await db.get('contacts', contactId);
  if (!c) return null;
  const acts = (await db.list('activities', 'contact_id = ?', [contactId], 'ORDER BY occurred_at DESC LIMIT 50'))
    .map((a) => ({ ...a, body: decField(dek, a.body_enc) }));
  const deals = await db.list('deals', 'contact_id = ?', [contactId]);
  const company = c.company_id ? await db.get('companies', c.company_id) : null;
  const res = scoreLead({ contact: c, email: decField(dek, c.email_enc), activities: acts, deals, company });
  await db.update('contacts', contactId, { lead_score: res.score, score_reasons: JSON.stringify(res.reasons.slice(0, 6)) });
  return res;
}

export async function reassessDeal(db, dek, dealId) {
  const d = await db.get('deals', dealId);
  if (!d) return null;
  const acts = (await db.query(
    'SELECT * FROM activities WHERE tenant_id = ? AND (deal_id = ? OR (contact_id = ? AND contact_id IS NOT NULL)) ORDER BY occurred_at DESC LIMIT 20',
    dealId, d.contact_id || '__none__')).map((a) => ({ ...a, body: decField(dek, a.body_enc) }));
  const openTasks = await db.list('tasks', "deal_id = ? AND status = 'open'", [dealId]);
  const res = assessDeal({ deal: d, activities: acts, openTasks });
  await db.update('deals', dealId, { probability: res.probability, ai_risk: JSON.stringify({ level: res.risk, reasons: res.reasons }), ai_next_action: res.nextAction });
  return res;
}

export async function refreshAllInsights(db, dek) {
  for (const c of await db.list('contacts')) await rescoreContact(db, dek, c.id);
  for (const d of await db.list('deals')) await reassessDeal(db, dek, d.id);
}

// Snapshot used by the dashboard and Copilot.
export async function buildSnapshot(db, dek, tenant) {
  const companies = new Map((await db.list('companies')).map((c) => [c.id, c]));
  const contacts = await db.list('contacts');
  const cmap = new Map(contacts.map((c) => [c.id, c]));
  const deals = await db.list('deals');
  const tasks = await db.list('tasks', "status = 'open'", [], 'ORDER BY due_date IS NULL, due_date');
  const nowMs = Date.now();
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);

  const open = deals.filter((d) => !['won', 'lost'].includes(d.stage));
  const won = deals.filter((d) => d.stage === 'won');
  const lost = deals.filter((d) => d.stage === 'lost');
  const name = (c) => (c ? `${c.first_name} ${c.last_name || ''}`.trim() : null);

  const kpi = {
    contacts: contacts.length,
    companies: companies.size,
    openDeals: open.length,
    openValue: open.reduce((a, d) => a + (d.amount || 0), 0),
    weighted: open.reduce((a, d) => a + (d.amount || 0) * ((d.probability ?? 20) / 100), 0),
    wonMonth: won.filter((d) => d.closed_at && new Date(d.closed_at) >= monthStart).reduce((a, d) => a + d.amount, 0),
    wonTotal: won.reduce((a, d) => a + d.amount, 0),
    winRate: won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : 0,
    openTasks: tasks.length,
    avgScore: contacts.length ? Math.round(contacts.reduce((a, c) => a + (c.lead_score || 0), 0) / contacts.length) : 0,
  };

  const parseRisk = (d) => { try { return JSON.parse(d.ai_risk || 'null'); } catch { return null; } };
  const atRisk = open.map((d) => ({ d, r: parseRisk(d) })).filter((x) => x.r?.level === 'high' || x.r?.level === 'medium')
    .sort((a, b) => (a.r.level === 'high' ? 0 : 1) - (b.r.level === 'high' ? 0 : 1) || b.d.amount - a.d.amount).slice(0, 6)
    .map(({ d, r }) => ({ id: d.id, title: d.title, amount: d.amount, stage: d.stage, level: r.level, reason: r.reasons?.find((x) => x.pts < 0)?.why || 'Multiple risk signals', next: d.ai_next_action || '', contact: name(cmap.get(d.contact_id)) }));

  const hotLeads = contacts.filter((c) => c.status !== 'churned' && (c.lead_score ?? 0) >= 60)
    .sort((a, b) => b.lead_score - a.lead_score).slice(0, 6)
    .map((c) => { const rs = c.score_reasons ? JSON.parse(c.score_reasons) : []; return { id: c.id, name: name(c), company: companies.get(c.company_id)?.name, score: c.lead_score, reason: rs.filter((x) => x.pts > 0).slice(0, 2).map((x) => x.why).join('; ') }; });

  const stale = contacts.filter((c) => c.status !== 'churned' && c.last_contacted_at && (nowMs - new Date(c.last_contacted_at)) / DAY > 30)
    .map((c) => ({ id: c.id, name: name(c), company: companies.get(c.company_id)?.name, days: Math.floor((nowMs - new Date(c.last_contacted_at)) / DAY) }))
    .sort((a, b) => b.days - a.days).slice(0, 8);

  const fmtDate = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : null);
  const taskRows = tasks.map((t) => ({ id: t.id, title: t.title, due: fmtDate(t.due_date), overdue: !!t.due_date && new Date(t.due_date).getTime() < nowMs, priority: t.priority }));

  const byStage = ['qualification', 'discovery', 'proposal', 'negotiation', 'won', 'lost'].map((s) => {
    const ds = deals.filter((d) => d.stage === s);
    return { stage: s, count: ds.length, value: ds.reduce((a, d) => a + d.amount, 0) };
  });

  // Won revenue for the last 6 months
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const m = new Date(); m.setDate(1); m.setMonth(m.getMonth() - i);
    const key = m.toISOString().slice(0, 7);
    months.push({ month: m.toLocaleString('en-US', { month: 'short' }), key, won: won.filter((d) => (d.closed_at || '').startsWith(key)).reduce((a, d) => a + d.amount, 0) });
  }

  const topDeals = open.sort((a, b) => b.amount * (b.probability ?? 20) - a.amount * (a.probability ?? 20)).slice(0, 5)
    .map((d) => ({ id: d.id, title: d.title, amount: d.amount, prob: d.probability ?? 20, stage: d.stage }));

  return { currency: tenant.currency || 'USD', kpi, atRisk, hotLeads, stale, tasks: taskRows, overdue: taskRows.filter((t) => t.overdue), byStage, months, topDeals };
}
