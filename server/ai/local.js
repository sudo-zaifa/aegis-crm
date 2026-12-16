// On-server AI engine. Deterministic, explainable, and never sends data anywhere.
// Used for scoring/risk always, and as the fallback for generative features when no
// external model is configured or the tenant chose "local only".

const DAY = 86_400_000;
const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / DAY) : Infinity);
const daysUntil = (iso) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / DAY) : Infinity);

// ---------- Sentiment ----------
const POS = 'great excellent good happy pleased love interested keen excited impressed agree approved approve yes perfect thanks thank appreciate positive promising strong win won signed ready helpful fantastic smooth confident satisfied delighted valuable fast easy'.split(' ');
const NEG = 'bad poor unhappy angry disappointed expensive costly concern concerned worried risk issue issues problem problems delay delayed cancel cancelled churn complaint complain slow difficult reject rejected no not unclear confused frustrated competitor cheaper budget freeze lost hold paused unresponsive escalate escalation bug broken'.split(' ');
const NEGATORS = new Set(['not', "don't", 'dont', 'no', 'never', "isn't", "wasn't", "aren't", 'without']);

export function sentiment(text = '') {
  const words = String(text).toLowerCase().match(/[a-z']+/g) || [];
  let score = 0, hits = 0;
  words.forEach((w, i) => {
    const neg = NEGATORS.has(words[i - 1]) || NEGATORS.has(words[i - 2]);
    if (POS.includes(w)) { score += neg ? -1 : 1; hits++; }
    else if (NEG.includes(w) && !NEGATORS.has(w)) { score += neg ? 0.5 : -1; hits++; }
  });
  if (!hits) return 0;
  return Math.max(-1, Math.min(1, Number((score / Math.sqrt(hits * 2)).toFixed(2))));
}
export const sentimentLabel = (s) => (s > 0.25 ? 'positive' : s < -0.25 ? 'negative' : 'neutral');

// ---------- Summarisation (extractive, TF-weighted) ----------
const STOP = new Set('a an the and or but if then of to in on for with at by from as is are was were be been it this that these those we you they i he she our your their my me us them will would can could should do did done have has had not no so too very just also about into over than more most other some such only own same up down out off again further once here there when where why how all any both each few its'.split(' '));

export function summarize(text = '', maxSentences = 3) {
  const sentences = String(text).replace(/\s+/g, ' ').match(/[^.!?\n]+[.!?]?/g)?.map((s) => s.trim()).filter((s) => s.length > 12) || [];
  if (sentences.length <= maxSentences) return sentences.join(' ');
  const freq = {};
  for (const w of String(text).toLowerCase().match(/[a-z]+/g) || []) if (!STOP.has(w) && w.length > 2) freq[w] = (freq[w] || 0) + 1;
  const scored = sentences.map((s, i) => {
    const ws = (s.toLowerCase().match(/[a-z]+/g) || []).filter((w) => !STOP.has(w));
    const sc = ws.reduce((a, w) => a + (freq[w] || 0), 0) / Math.max(4, ws.length);
    const signal = /(decid|agree|budget|price|deadline|next step|sign|contract|concern|risk|timeline|approv)/i.test(s) ? 1.5 : 0;
    return { s, i, sc: sc + signal + (i === 0 ? 0.5 : 0) };
  });
  return scored.sort((a, b) => b.sc - a.sc).slice(0, maxSentences).sort((a, b) => a.i - b.i).map((x) => x.s).join(' ');
}

// ---------- Action items & due-date parsing ----------
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function parseDue(text) {
  const t = text.toLowerCase();
  const d = new Date(); d.setHours(17, 0, 0, 0);
  if (/\btoday|eod|end of day\b/.test(t)) return d.toISOString();
  if (/\btomorrow\b/.test(t)) return new Date(d.getTime() + DAY).toISOString();
  if (/\bnext week\b/.test(t)) return new Date(d.getTime() + 7 * DAY).toISOString();
  if (/\bend of (the )?month\b/.test(t)) { const e = new Date(d.getFullYear(), d.getMonth() + 1, 0, 17); return e.toISOString(); }
  const inN = t.match(/\bin (\d{1,2}) days?\b/); if (inN) return new Date(d.getTime() + Number(inN[1]) * DAY).toISOString();
  const wd = WEEKDAYS.findIndex((w) => new RegExp(`\\b(by |on |this |next )?${w}\\b`).test(t));
  if (wd >= 0) { let add = (wd - d.getDay() + 7) % 7 || 7; return new Date(d.getTime() + add * DAY).toISOString(); }
  const iso = t.match(/\b(20\d\d-\d\d-\d\d)\b/); if (iso) return new Date(iso[1] + 'T17:00:00').toISOString();
  return null;
}

const ACTION_RE = /\b(will|need(s)? to|must|should|to do|todo|action|follow[- ]?up|send|share|schedule|book|prepare|draft|review|call|email|set up|arrange|confirm|deliver|update)\b/i;
export function extractActionItems(text = '') {
  const lines = String(text).split(/\n|(?<=[.!?])\s+/).map((l) => l.replace(/^[\s\-*•\d.)]+/, '').trim()).filter(Boolean);
  const items = [];
  for (const l of lines) {
    if (l.length < 8 || l.length > 220) continue;
    if (!ACTION_RE.test(l)) continue;
    let title = l.replace(/^(action( item)?|todo|to do|next steps?)\s*[:\-]\s*/i, '').replace(/\.$/, '');
    title = title.charAt(0).toUpperCase() + title.slice(1);
    const priority = /\burgent|asap|critical|immediately|today\b/i.test(l) ? 'high' : /\bwhen possible|eventually|nice to have\b/i.test(l) ? 'low' : 'medium';
    items.push({ title: title.slice(0, 140), due_date: parseDue(l), priority });
  }
  const seen = new Set();
  return items.filter((i) => { const k = i.title.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
}

// ---------- Lead scoring (explainable) ----------
const SENIOR = /\b(ceo|cto|cfo|coo|cio|ciso|founder|owner|president|vp|vice president|director|head|chief|partner|gm|general manager)\b/i;
const FREEMAIL = /@(gmail|yahoo|hotmail|outlook|live|icloud|proton|aol)\./i;

export function scoreLead({ contact, email, activities = [], deals = [], company }) {
  const reasons = [];
  let s = 20;
  const add = (pts, why) => { s += pts; reasons.push({ pts, why }); };

  if (contact.title && SENIOR.test(contact.title)) add(18, `Decision-maker title (${contact.title})`);
  else if (contact.title) add(6, 'Job title on file');
  if (email && !FREEMAIL.test(email)) add(8, 'Business email domain');
  else if (email) add(-4, 'Personal email domain');
  if (company?.size && /(201|500|1000|5000|\+)/.test(company.size)) add(8, `Company size ${company.size}`);

  const recent = activities.filter((a) => daysSince(a.occurred_at) <= 30);
  if (recent.length >= 3) add(16, `${recent.length} interactions in last 30 days`);
  else if (recent.length) add(8, `${recent.length} interaction(s) in last 30 days`);
  const last = daysSince(contact.last_contacted_at || activities[0]?.occurred_at);
  if (last > 60 && last !== Infinity) add(-12, `No contact for ${last} days`);
  if (activities.some((a) => a.type === 'meeting' && daysSince(a.occurred_at) <= 45)) add(10, 'Recent meeting held');

  const sents = activities.map((a) => a.sentiment).filter((x) => typeof x === 'number');
  if (sents.length) {
    const avg = sents.reduce((a, b) => a + b, 0) / sents.length;
    if (avg > 0.25) add(10, 'Positive conversation sentiment');
    else if (avg < -0.25) add(-10, 'Negative conversation sentiment');
  }
  const open = deals.filter((d) => !['won', 'lost'].includes(d.stage));
  if (open.length) add(12, `${open.length} open deal(s)`);
  if (deals.some((d) => d.stage === 'won')) add(10, 'Existing customer (won deal)');
  if (contact.source && /referral|partner|inbound|event/i.test(contact.source)) add(6, `High-intent source (${contact.source})`);
  if (contact.status === 'churned') add(-15, 'Previously churned');

  const score = Math.max(0, Math.min(100, Math.round(s)));
  return { score, grade: score >= 75 ? 'A' : score >= 55 ? 'B' : score >= 35 ? 'C' : 'D', reasons: reasons.sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts)) };
}

// ---------- Deal risk / win probability / next best action ----------
export const STAGES = ['qualification', 'discovery', 'proposal', 'negotiation', 'won', 'lost'];
const STAGE_BASE = { qualification: 15, discovery: 30, proposal: 50, negotiation: 70, won: 100, lost: 0 };

export function assessDeal({ deal, activities = [], openTasks = [] }) {
  if (deal.stage === 'won') return { probability: 100, risk: 'none', reasons: [{ why: 'Deal won' }], nextAction: 'Plan onboarding and ask for a referral or case study.' };
  if (deal.stage === 'lost') return { probability: 0, risk: 'none', reasons: [{ why: 'Deal lost' }], nextAction: 'Log the loss reason and set a 90-day re-engagement reminder.' };

  let p = STAGE_BASE[deal.stage] ?? 20;
  const reasons = [];
  const adj = (d, why) => { p += d; reasons.push({ pts: d, why }); };

  const last = daysSince(activities[0]?.occurred_at);
  if (last === Infinity) adj(-10, 'No activity logged on this deal');
  else if (last > 21) adj(-15, `No activity for ${last} days`);
  else if (last <= 7) adj(6, 'Active in the last week');

  const sents = activities.slice(0, 5).map((a) => a.sentiment).filter((x) => typeof x === 'number');
  if (sents.length) {
    const avg = sents.reduce((a, b) => a + b, 0) / sents.length;
    if (avg < -0.25) adj(-12, 'Recent conversations trend negative');
    else if (avg > 0.25) adj(8, 'Recent conversations trend positive');
  }
  const toClose = daysUntil(deal.close_date);
  if (toClose < 0) adj(-12, `Close date passed ${-toClose} day(s) ago`);
  else if (toClose <= 14 && STAGE_BASE[deal.stage] < 50) adj(-8, 'Closing soon but still early-stage');
  if (activities.some((a) => /competitor|cheaper|budget freeze|on hold|paused/i.test(`${a.subject} ${a.body || ''}`))) adj(-10, 'Competitor / budget objection mentioned');
  if (activities.some((a) => a.type === 'meeting' && daysSince(a.occurred_at) <= 14)) adj(5, 'Meeting in last 2 weeks');
  if (!openTasks.length) adj(-4, 'No next step scheduled');

  p = Math.max(1, Math.min(99, Math.round(p)));
  const neg = reasons.filter((r) => r.pts < 0).reduce((a, r) => a - r.pts, 0);
  const risk = neg >= 25 ? 'high' : neg >= 12 ? 'medium' : 'low';

  let nextAction;
  if (toClose < 0) nextAction = 'Close date has passed — confirm the new timeline with the buyer and update the forecast.';
  else if (last > 21 || last === Infinity) nextAction = 'Re-engage: send a short value-focused check-in and propose a 20-minute call.';
  else if (reasons.some((r) => /objection/.test(r.why))) nextAction = 'Address the pricing/competitor objection with an ROI summary and a tailored option.';
  else if (deal.stage === 'qualification') nextAction = 'Book a discovery call to confirm budget, authority, need and timeline (BANT).';
  else if (deal.stage === 'discovery') nextAction = 'Summarise discovered pain points and agree on proposal scope and decision criteria.';
  else if (deal.stage === 'proposal') nextAction = 'Walk the decision-maker through the proposal live and agree on a decision date.';
  else if (deal.stage === 'negotiation') nextAction = 'Send the contract with a clear signing deadline and loop in the economic buyer.';
  if (!openTasks.length) nextAction += ' Then schedule the follow-up as a task.';
  return { probability: p, risk, reasons: reasons.sort((a, b) => a.pts - b.pts), nextAction };
}

// ---------- Email drafting ----------
export function draftEmail({ purpose = 'follow_up', tone = 'professional', contactName = 'there', companyName, dealTitle, lastNote, senderName = 'The team', points = '' }) {
  const first = String(contactName).split(' ')[0] || 'there';
  const warm = tone === 'friendly';
  const greet = warm ? `Hi ${first},` : `Dear ${first},`;
  const close = warm ? `Cheers,\n${senderName}` : `Kind regards,\n${senderName}`;
  const ref = lastNote ? summarize(lastNote, 1) : '';
  const extra = points ? `\n\n${points.split('\n').filter(Boolean).map((p) => `• ${p.replace(/^[-•*]\s*/, '')}`).join('\n')}` : '';
  const T = {
    follow_up: {
      subject: dealTitle ? `Next steps on ${dealTitle}` : `Following up${companyName ? ` — ${companyName}` : ''}`,
      body: `${greet}\n\n${warm ? 'Thanks again for the chat!' : 'Thank you for your time during our recent conversation.'}${ref ? ` To recap: ${ref}` : ''}${extra}\n\nWould you have 20 minutes this week to agree on next steps? I'm happy to work around your schedule.\n\n${close}`,
    },
    intro: {
      subject: `Introduction${companyName ? ` — helping ${companyName}` : ''}`,
      body: `${greet}\n\nI lead client partnerships here and work with teams like ${companyName || 'yours'} to streamline how they manage customer relationships.${extra}\n\nIf it's useful, I'd welcome a brief call to understand your priorities and share how similar teams have saved time.\n\n${close}`,
    },
    proposal: {
      subject: `Proposal${dealTitle ? `: ${dealTitle}` : ''}`,
      body: `${greet}\n\nAs promised, please find our proposal${dealTitle ? ` for ${dealTitle}` : ''} attached.${ref ? ` It reflects what we discussed: ${ref}` : ''}${extra}\n\nI'd suggest a short walkthrough so we can answer questions and confirm the timeline. Does Thursday or Friday suit you?\n\n${close}`,
    },
    re_engage: {
      subject: `Checking in${companyName ? ` — ${companyName}` : ''}`,
      body: `${greet}\n\nIt's been a little while since we last spoke, so I wanted to check in. Priorities often shift — is improving your customer workflow still on the agenda this quarter?${extra}\n\nIf the timing isn't right, just let me know and I'll follow up later.\n\n${close}`,
    },
    thank_you: {
      subject: 'Thank you',
      body: `${greet}\n\nThank you for choosing to work with us${companyName ? ` at ${companyName}` : ''}. We're excited to get started.${extra}\n\nYour onboarding lead will be in touch within one business day with the next steps.\n\n${close}`,
    },
  };
  return T[purpose] || T.follow_up;
}

// ---------- Natural-language search → structured filters ----------
export function parseQuery(q = '') {
  const t = q.toLowerCase();
  const f = { entity: /\bdeal|opportunit|pipeline\b/.test(t) ? 'deals' : 'contacts' };
  for (const s of ['lead', 'prospect', 'customer', 'churned']) if (new RegExp(`\\b${s}s?\\b`).test(t)) f.status = s;
  if (f.status === 'lead' && /\b(hot|top|best|warm|cold|stale)\s+leads?\b/.test(t)) delete f.status; // "hot leads" = any high-score contact
  for (const s of STAGES) if (t.includes(s)) f.stage = s;
  if (/\b(hot|best|top|high[- ]?(score|quality|intent))\b/.test(t)) f.minScore = 70;
  const sc = t.match(/score (?:above|over|>|greater than) ?(\d+)/); if (sc) f.minScore = Number(sc[1]);
  const amt = t.match(/(?:over|above|more than|>)\s*\$?(\d+(?:\.\d+)?)\s*(k|m)?/);
  if (amt) f.minAmount = Number(amt[1]) * (amt[2] === 'k' ? 1e3 : amt[2] === 'm' ? 1e6 : 1);
  const stale = t.match(/(?:not|no) (?:contacted|touched|spoken|activity)[^\d]*(\d+)\s*(day|week|month)/);
  if (stale) f.staleDays = Number(stale[1]) * (stale[2] === 'week' ? 7 : stale[2] === 'month' ? 30 : 1);
  else if (/\b(stale|cold|neglected|going cold)\b/.test(t)) f.staleDays = 30;
  if (/\bat risk|risky|slipping\b/.test(t)) { f.entity = 'deals'; f.risk = 'high'; }
  const close = t.match(/clos\w* (?:in|within) (?:the )?(?:next )?(\d+)?\s*(day|week|month)/);
  if (close) f.closingWithinDays = (Number(close[1]) || 1) * (close[2] === 'week' ? 7 : close[2] === 'month' ? 30 : 1);
  else if (/this month/.test(t)) f.closingWithinDays = 30;
  if (/\b(ceo|cto|cfo|founder|director|vp|head)s?\b/.test(t)) f.title = t.match(/\b(ceo|cto|cfo|founder|director|vp|head)/)[1];
  const inMatch = q.match(/\b(?:in|from|at)\s+([A-Z][\w&.-]+(?:\s[A-Z][\w&.-]+)*)/); if (inMatch) f.text = inMatch[1];
  return f;
}

// ---------- Copilot (intent-based over a data snapshot) ----------
export function copilotAnswer(question, snap) {
  const q = question.toLowerCase();
  const money = (n) => `${snap.currency} ${Math.round(n).toLocaleString('en-US')}`;
  const list = (rows, fmt) => rows.length ? rows.map((r, i) => `${i + 1}. ${fmt(r)}`).join('\n') : '_None right now._';

  if (/risk|slipping|at risk|worr/.test(q)) {
    return `**Deals at risk** (${snap.atRisk.length})\n\n${list(snap.atRisk, (d) => `**${d.title}** — ${money(d.amount)}, ${d.stage}. ${d.reason}. _Next:_ ${d.next}`)}`;
  }
  if (/forecast|revenue|quota|pipeline (value|worth)|how much/.test(q)) {
    return `**Pipeline forecast**\n\n• Open pipeline: ${money(snap.kpi.openValue)} across ${snap.kpi.openDeals} deals\n• AI-weighted forecast: **${money(snap.kpi.weighted)}**\n• Won this month: ${money(snap.kpi.wonMonth)}\n• Win rate (all time): ${snap.kpi.winRate}%\n\nBiggest swing deals:\n${list(snap.topDeals.slice(0, 3), (d) => `${d.title} — ${money(d.amount)} at ${d.prob}%`)}`;
  }
  if (/hot|best lead|top lead|who should i (call|contact)|prioriti/.test(q)) {
    return `**Highest-priority contacts to reach today**\n\n${list(snap.hotLeads, (c) => `**${c.name}**${c.company ? ` (${c.company})` : ''} — score ${c.score}. ${c.reason}`)}`;
  }
  if (/task|to-?do|overdue|follow/.test(q)) {
    return `**Your open tasks** — ${snap.overdue.length} overdue\n\n${list(snap.tasks.slice(0, 8), (t) => `${t.overdue ? '⚠️ ' : ''}${t.title}${t.due ? ` (due ${t.due})` : ''}`)}`;
  }
  if (/stale|cold|neglect|haven'?t (talked|spoken)/.test(q)) {
    return `**Relationships going cold** (no contact in 30+ days)\n\n${list(snap.stale, (c) => `${c.name}${c.company ? ` (${c.company})` : ''} — last contact ${c.days} days ago`)}`;
  }
  if (/summar|overview|brief|how are we doing|status/.test(q)) {
    return `**Workspace briefing**\n\n• ${snap.kpi.contacts} contacts, ${snap.kpi.openDeals} open deals worth ${money(snap.kpi.openValue)}\n• Weighted forecast ${money(snap.kpi.weighted)}; ${snap.atRisk.length} deal(s) at high risk\n• ${snap.overdue.length} overdue task(s); ${snap.stale.length} contact(s) going cold\n\n**Recommended focus:** ${snap.atRisk[0] ? `rescue “${snap.atRisk[0].title}” (${snap.atRisk[0].next})` : snap.hotLeads[0] ? `call ${snap.hotLeads[0].name}, your hottest lead` : 'keep logging activity so AI insights stay sharp'}.`;
  }
  return `Here's what I can help with right now:\n\n• “Which deals are at risk?”\n• “What's our forecast this month?”\n• “Who should I call today?”\n• “What tasks are overdue?”\n• “Which contacts are going cold?”\n• “Give me a briefing.”\n\n_Tip: connect an external model (Anthropic or OpenAI-compatible) in the server config for open-ended questions — data is redacted before it leaves the server._`;
}

// ---------- Duplicate detection ----------
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function lev(a, b) {
  if (a === b) return 0;
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}
export function findDuplicates(contacts) {
  const out = [];
  for (let i = 0; i < contacts.length; i++) for (let j = i + 1; j < contacts.length; j++) {
    const a = contacts[i], b = contacts[j];
    const why = [];
    if (a.email && a.email_bidx && a.email_bidx === b.email_bidx) why.push('same email');
    const na = norm(a.first_name + a.last_name), nb = norm(b.first_name + b.last_name);
    if (na && nb && na.length > 3 && lev(na, nb) <= 2) why.push('similar name');
    if (why.length && (why.includes('same email') || a.company_id === b.company_id)) out.push({ a: a.id, b: b.id, why: why.join(' + '), confidence: why.length === 2 ? 0.95 : why[0] === 'same email' ? 0.9 : 0.7 });
  }
  return out.slice(0, 25);
}
