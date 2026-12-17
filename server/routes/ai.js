import { Router } from 'express';
import { decField } from '../lib/crypto.js';
import { config } from '../lib/config.js';
import { wrap, bad, notFound, audit, requireTenant, str, oneOf, rateLimit } from '../lib/http.js';
import { buildSnapshot, rescoreContact, reassessDeal, refreshAllInsights, serializeContact, serializeDeal } from '../lib/insights.js';
import { generate, providerFor, parseJsonBlock, monthlyAiUsage, recordUsage, assertAiAllowed } from '../ai/engine.js';
import { createRedactor } from '../ai/redact.js';
import * as L from '../ai/local.js';

const r = Router();
const READ = requireTenant('viewer');
const USE = requireTenant('sales');
r.use(rateLimit({ name: 'ai', windowMs: 60_000, max: 40, key: (req) => (req.headers.authorization || '').slice(-24) }));

// Everything the redactor should pseudonymise for this tenant.
async function entitiesFor(req) {
  const ents = [{ type: 'ORG', value: req.tenant.name }];
  for (const c of await req.db.list('contacts')) {
    const full = `${c.first_name} ${c.last_name || ''}`.trim();
    ents.push({ type: 'PERSON', value: full });
    if (c.last_name && c.last_name.length > 3) ents.push({ type: 'PERSON', value: c.last_name });
    if (c.first_name.length > 3) ents.push({ type: 'PERSON', value: c.first_name });
  }
  for (const co of await req.db.list('companies')) { ents.push({ type: 'COMPANY', value: co.name }); if (co.domain) ents.push({ type: 'DOMAIN', value: co.domain }); }
  for (const u of await req.db.list('users')) ents.push({ type: 'PERSON', value: u.name });
  return ents;
}

r.get('/status', READ, wrap(async (req, res) => {
  const plan = config.plans[req.tenant.plan];
  res.json({
    enabled: !!req.tenant.ai_enabled, mode: req.tenant.ai_mode, provider: providerFor(req.tenant),
    externalConfigured: config.ai.provider !== 'local', redaction: !!req.tenant.ai_redaction,
    used: await monthlyAiUsage(req.tenant.id), limit: plan.aiCredits,
  });
}));

// Transparency: show exactly what an external model would receive.
r.post('/redaction-preview', READ, wrap(async (req, res) => {
  const text = str(req.body.text, { required: true, name: 'Text', max: 5000 });
  const red = createRedactor(await entitiesFor(req));
  res.json({ redacted: red.redact(text), replacements: red.count, tokens: red.tokens() });
}));

r.post('/copilot', USE, wrap(async (req, res) => {
  const question = str(req.body.question, { required: true, name: 'Question', max: 1000 });
  const snap = await buildSnapshot(req.db, req.dek, req.tenant);
  const history = Array.isArray(req.body.history) ? req.body.history.slice(-6) : [];
  const out = await generate({
    tenant: req.tenant, userId: req.user.id, feature: 'copilot', entities: await entitiesFor(req),
    buildPrompt: (redact) => redact(`CRM snapshot (JSON):\n${JSON.stringify({ ...snap, recent: undefined })}\n\n` +
      (history.length ? `Conversation so far:\n${history.map((h) => `${h.role}: ${h.content}`).join('\n')}\n\n` : '') +
      `User question: ${question}\n\nAnswer using only the snapshot. Reference deals/contacts by name. Suggest concrete next actions.`),
    fallback: () => ({ answer: L.copilotAnswer(question, snap) }),
    parse: (t) => ({ answer: t }),
    maxTokens: 900,
  });
  await audit(req, 'ai.copilot', 'ai', null, { provider: out._ai.provider, redactions: out._ai.redactions });
  res.json(out);
}));

r.post('/summarize', USE, wrap(async (req, res) => {
  const text = str(req.body.text, { required: true, name: 'Notes', max: 20000 });
  const local = () => ({ summary: L.summarize(text, 3), action_items: L.extractActionItems(text), sentiment: L.sentiment(text), sentiment_label: L.sentimentLabel(L.sentiment(text)) });
  const out = await generate({
    tenant: req.tenant, userId: req.user.id, feature: 'summarize', entities: await entitiesFor(req),
    buildPrompt: (redact) => `Summarise these sales/meeting notes and extract action items.\nReturn ONLY JSON: {"summary": "2-3 sentences", "action_items": [{"title": "...", "due_hint": "e.g. Friday / next week / null", "priority": "low|medium|high"}], "sentiment": number between -1 and 1, "risks": ["..."]}\n\nNotes:\n"""${redact(text)}"""`,
    fallback: local,
    parse: (t) => {
      const j = parseJsonBlock(t);
      const s = Number(j.sentiment) || 0;
      return { summary: j.summary, risks: j.risks || [], sentiment: s, sentiment_label: L.sentimentLabel(s),
        action_items: (j.action_items || []).slice(0, 8).map((a) => ({ title: a.title, priority: ['low', 'medium', 'high'].includes(a.priority) ? a.priority : 'medium', due_date: a.due_hint ? L.parseDue(String(a.due_hint)) : null })) };
    },
  });
  await audit(req, 'ai.summarize', 'ai', null, { provider: out._ai.provider, redactions: out._ai.redactions });
  res.json(out);
}));

r.post('/draft-email', USE, wrap(async (req, res) => {
  const purpose = oneOf(req.body.purpose, ['follow_up', 'intro', 'proposal', 're_engage', 'thank_you'], 'purpose', 'follow_up');
  const tone = oneOf(req.body.tone, ['professional', 'friendly', 'concise'], 'tone', 'professional');
  const points = str(req.body.points, { max: 2000 }) || '';
  const c = req.body.contact_id ? await req.db.get('contacts', req.body.contact_id) : null;
  if (req.body.contact_id && !c) throw notFound('Contact');
  const d = req.body.deal_id ? await req.db.get('deals', req.body.deal_id) : null;
  const company = c?.company_id ? await req.db.get('companies', c.company_id) : d?.company_id ? await req.db.get('companies', d.company_id) : null;
  const last = c ? await req.db.list('activities', 'contact_id = ?', [c.id], 'ORDER BY occurred_at DESC LIMIT 3') : [];
  const lastNotes = last.map((a) => `${a.type} (${a.occurred_at.slice(0, 10)}): ${a.subject}. ${decField(req.dek, a.body_enc)}`).join('\n');
  const ctx = { contactName: c ? `${c.first_name} ${c.last_name || ''}`.trim() : 'there', companyName: company?.name, dealTitle: d?.title, lastNote: last[0] ? decField(req.dek, last[0].body_enc) : '', senderName: req.user.name, points, purpose, tone };
  const out = await generate({
    tenant: req.tenant, userId: req.user.id, feature: 'draft_email', entities: await entitiesFor(req),
    buildPrompt: (redact) => redact(`Write a ${tone} B2B sales email. Purpose: ${purpose.replace('_', ' ')}.\nRecipient: ${ctx.contactName}${c?.title ? `, ${c.title}` : ''}${company ? ` at ${company.name}` : ''}.\n${d ? `Deal: ${d.title} (stage ${d.stage}).\n` : ''}Sender: ${ctx.senderName}.\nRecent interactions:\n${lastNotes || 'none'}\n${points ? `Points to include:\n${points}\n` : ''}\nReturn ONLY JSON: {"subject": "...", "body": "plain text email with greeting and sign-off"}. Keep it under 160 words.`),
    fallback: () => L.draftEmail(ctx),
    parse: (t) => { const j = parseJsonBlock(t); return { subject: j.subject, body: j.body }; },
  });
  await audit(req, 'ai.draft_email', 'contact', c?.id, { provider: out._ai.provider, purpose });
  res.json(out);
}));

r.post('/contacts/:id/brief', USE, wrap(async (req, res) => {
  const c = await req.db.get('contacts', req.params.id); if (!c) throw notFound('Contact');
  const acts = await req.db.list('activities', 'contact_id = ?', [c.id], 'ORDER BY occurred_at DESC LIMIT 15');
  const deals = await req.db.list('deals', 'contact_id = ?', [c.id]);
  const company = c.company_id ? await req.db.get('companies', c.company_id) : null;
  const timeline = acts.map((a) => `- ${a.occurred_at.slice(0, 10)} ${a.type}: ${a.subject}. ${decField(req.dek, a.body_enc)}`).join('\n');
  const score = await rescoreContact(req.db, req.dek, c.id);
  const name = `${c.first_name} ${c.last_name || ''}`.trim();
  const out = await generate({
    tenant: req.tenant, userId: req.user.id, feature: 'contact_brief', entities: await entitiesFor(req),
    buildPrompt: (redact) => redact(`Write a pre-call brief for ${name}${c.title ? ` (${c.title})` : ''}${company ? ` at ${company.name}` : ''}. Status: ${c.status}. Lead score ${score.score}/100.\nDeals: ${deals.map((d) => `${d.title} – ${d.stage} – ${d.amount}`).join('; ') || 'none'}\nTimeline (newest first):\n${timeline || 'no activity yet'}\n\nFormat: **Relationship summary** (2 sentences), **What they care about** (bullets), **Watch-outs** (bullets), **Suggested opener** (1 sentence).`),
    fallback: () => {
      const all = acts.map((a) => `${a.subject}. ${decField(req.dek, a.body_enc)}`).join(' ');
      const s = L.sentiment(all);
      const open = deals.filter((d) => !['won', 'lost'].includes(d.stage));
      return { brief: `**Relationship summary**\n${name} is a ${c.status}${company ? ` at ${company.name}` : ''} with a lead score of ${score.score}/100 (grade ${score.grade}). ${acts.length ? `There have been ${acts.length} logged interactions; overall tone is ${L.sentimentLabel(s)}.` : 'No interactions have been logged yet.'}\n\n**What they care about**\n${acts.length ? `• ${L.summarize(all, 2)}` : '• Unknown yet — use discovery questions.'}\n\n**Watch-outs**\n${score.reasons.filter((r) => r.pts < 0).map((r) => `• ${r.why}`).join('\n') || '• None detected'}\n\n**Open deals**\n${open.map((d) => `• ${d.title} — ${d.stage}`).join('\n') || '• None'}\n\n**Suggested opener**\n“${acts[0] ? `When we last spoke${acts[0].occurred_at ? ` on ${new Date(acts[0].occurred_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}` : ''}, ${L.summarize(decField(req.dek, acts[0].body_enc), 1).replace(/^./, (x) => x.toLowerCase()).replace(/\.$/, '')} — how has that moved forward on your side?` : `I'd love to understand what's top of mind for ${company?.name || 'your team'} this quarter.`}”` };
    },
    parse: (t) => ({ brief: t }),
  });
  await audit(req, 'ai.contact_brief', 'contact', c.id, { provider: out._ai.provider });
  res.json({ ...out, score });
}));

r.post('/search', READ, wrap(async (req, res) => {
  const q = str(req.body.q, { required: true, name: 'Query', max: 300 });
  await assertAiAllowed(req.tenant);
  const f = L.parseQuery(q);
  const DAY = 86_400_000;
  const cos = new Map((await req.db.list('companies')).map((c) => [c.id, c]));
  const textHit = (s) => !f.text || String(s || '').toLowerCase().includes(f.text.toLowerCase());
  let results;
  if (f.entity === 'deals') {
    const contacts = new Map((await req.db.list('contacts')).map((c) => [c.id, `${c.first_name} ${c.last_name || ''}`.trim()]));
    results = (await req.db.list('deals')).filter((d) =>
      (!f.stage || d.stage === f.stage) && (!f.minAmount || d.amount >= f.minAmount) &&
      (!f.risk || JSON.parse(d.ai_risk || '{}').level === f.risk) &&
      (!f.closingWithinDays || (d.close_date && new Date(d.close_date) - Date.now() <= f.closingWithinDays * DAY && !['won', 'lost'].includes(d.stage))) &&
      textHit(`${d.title} ${cos.get(d.company_id)?.name}`)).map((d) => serializeDeal(d, { contacts, companies: cos }));
  } else {
    results = (await req.db.list('contacts')).filter((c) =>
      (!f.status || c.status === f.status) && (!f.minScore || (c.lead_score ?? 0) >= f.minScore) &&
      (!f.title || (c.title || '').toLowerCase().includes(f.title)) &&
      (!f.staleDays || !c.last_contacted_at || Date.now() - new Date(c.last_contacted_at) > f.staleDays * DAY) &&
      textHit(`${c.first_name} ${c.last_name} ${cos.get(c.company_id)?.name}`))
      .sort((a, b) => (b.lead_score ?? 0) - (a.lead_score ?? 0))
      .map((c) => serializeContact(c, req.dek, { masked: !!req.actor.readOnly, companies: cos }));
  }
  if (req.user) await recordUsage(req.tenant, req.user.id, 'nl_search', 'local');
  res.json({ filters: f, entity: f.entity, results: results.slice(0, 100) });
}));

r.post('/contacts/:id/score', USE, wrap(async (req, res) => {
  const s = await rescoreContact(req.db, req.dek, req.params.id); if (!s) throw notFound('Contact');
  res.json(s);
}));
r.post('/deals/:id/assess', USE, wrap(async (req, res) => {
  const a = await reassessDeal(req.db, req.dek, req.params.id); if (!a) throw notFound('Deal');
  res.json(a);
}));
r.get('/duplicates', READ, wrap(async (req, res) => {
  const contacts = await req.db.list('contacts');
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const cos = new Map((await req.db.list('companies')).map((c) => [c.id, c]));
  const pairs = L.findDuplicates(contacts.map((c) => ({ ...c, email: !!c.email_enc })));
  res.json(pairs.map((p) => ({ ...p, a: serializeContact(byId.get(p.a), req.dek, { masked: !!req.actor.readOnly, companies: cos }), b: serializeContact(byId.get(p.b), req.dek, { masked: !!req.actor.readOnly, companies: cos }) })));
}));
r.post('/refresh', requireTenant('manager'), wrap(async (req, res) => {
  await refreshAllInsights(req.db, req.dek);
  await audit(req, 'ai.refresh_insights', 'ai');
  res.json({ ok: true });
}));

export default r;
