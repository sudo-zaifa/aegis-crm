// Demo data. Run `npm run seed` to reset. All people/companies are fictional.
import path from 'node:path';
import { initDb, closeDb, resetDb, run, id, scoped, one } from './lib/db.js';
import { hashPassword, newWrappedDek, unwrapDek, encField, blindIndex } from './lib/crypto.js';
import { sentiment } from './ai/local.js';
import { refreshAllInsights } from './lib/insights.js';

export const DEMO = {
  provider: { email: 'admin@aegis-crm.dev', password: process.env.PROVIDER_ADMIN_PASSWORD || 'Provider#2026' },
  tenantPassword: process.env.DEMO_PASSWORD || 'Demo#2026pass',
};

let s = 42;
const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const iso = (daysAgo, h = 10) => { const d = new Date(Date.now() - daysAgo * 864e5); d.setHours(h, Math.floor(rnd() * 60)); return d.toISOString(); };

const FIRST = ['Ayesha', 'Bilal', 'Hira', 'Usman', 'Fatima', 'Omar', 'Zainab', 'Hamza', 'Mariam', 'Ali', 'Sana', 'Daniyal', 'Noor', 'Saad', 'Amna', 'Faisal', 'Iqra', 'Talha', 'Laura', 'James', 'Priya', 'Chen', 'Elena', 'Marcus', 'Sofia', 'David', 'Aisha', 'Kamran', 'Rabia', 'Imran'];
const LAST = ['Khan', 'Ahmed', 'Malik', 'Qureshi', 'Siddiqui', 'Raza', 'Hussain', 'Shah', 'Butt', 'Chaudhry', 'Mirza', 'Sheikh', 'Bennett', 'Patel', 'Wong', 'Rossi', 'Fischer', 'Novak', 'Haddad', 'Farooq'];
const TITLES = ['CEO', 'Operations Manager', 'Head of Procurement', 'CFO', 'IT Director', 'Facilities Manager', 'Founder', 'VP Sales', 'Plant Manager', 'Purchasing Officer', 'General Manager', 'Project Engineer', 'Marketing Lead', 'COO'];
const SOURCES = ['Referral', 'Website', 'Event', 'LinkedIn', 'Cold outreach', 'Partner', 'Inbound'];

const NOTES = {
  positive: [
    'Great call. They are impressed with the proposal and the CFO approved budget for Q1. Next step: send the contract by Friday.',
    'Very positive meeting. Team is excited about the rollout and wants a pilot at two sites. Will schedule a technical walkthrough next week.',
    'They signed off on the scope. Confident about timeline. Need to confirm installation dates with the operations team tomorrow.',
    'Helpful discovery session — clear pain around manual reporting. Strong fit. Prepare ROI summary and share by Thursday.',
  ],
  neutral: [
    'Intro call. Discussed current setup and rough requirements. Will send case studies and book a follow-up in 2 weeks.',
    'Sent pricing sheet. Waiting for internal review on their side. Follow up next week.',
    'Quarterly check-in. Usage is steady. Asked about integrations with their ERP — need to share API docs.',
    'Demo delivered to three stakeholders. Questions about data residency and onboarding time.',
  ],
  negative: [
    'Concerned about price — says a competitor is cheaper. Budget freeze until next quarter. Deal on hold.',
    'Frustrated with delayed delivery last month. Escalation from their COO. Need to fix the issue urgently.',
    'Unresponsive for two weeks. Procurement says decision is paused. Risk of losing this one.',
    'Not happy with the onboarding — unclear documentation and slow support response. Must call them today.',
  ],
};

async function buildTenant({ name, slug, plan, currency, industry, country, owner, extraUsers = [], companies, nContacts, nDeals, amountScale, status = 'active' }) {
  const tid = id('tn');
  const wrapped = newWrappedDek();
  await run(`INSERT INTO tenants (id, name, slug, plan, status, billing_email, industry, country, currency, dek_wrapped, dpa_accepted_at, created_at, suspended_reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, tid, name, slug, plan, status, owner.email, industry, country, currency, wrapped, iso(200), iso(210), status === 'suspended' ? 'Invoice overdue (60 days)' : null);
  const db = scoped(tid);
  const dek = unwrapDek(tid, wrapped);
  const pw = hashPassword(DEMO.tenantPassword);
  const users = await Promise.all([owner, ...extraUsers].map(async (u, i) => await db.insert('users', { id: id('us'), email: u.email, name: u.name, role: u.role, password_hash: pw, created_at: iso(200 - i), last_login: iso(Math.floor(rnd() * 5)) })));

  const cos = await Promise.all(companies.map(async ([cname, domain, ind, size, city]) => await db.insert('companies', { id: id('co'), name: cname, domain, industry: ind, size, city, owner_id: pick(users).id, created_at: iso(150), updated_at: iso(20) })));

  const contacts = [];
  const usedNames = new Set();
  for (let i = 0; i < nContacts; i++) {
    let f, l; do { f = pick(FIRST); l = pick(LAST); } while (usedNames.has(f + l)); usedNames.add(f + l);
    const co = cos[i % cos.length];
    const email = `${f}.${l}@${co.domain}`.toLowerCase();
    const status = i < 3 ? 'customer' : pick(['lead', 'lead', 'prospect', 'prospect', 'customer', 'churned']);
    const phone = currency === 'PKR' ? `+92 3${Math.floor(rnd() * 5)}${Math.floor(rnd() * 10)} ${Math.floor(1000000 + rnd() * 8999999)}` : `+1 415 ${Math.floor(200 + rnd() * 700)} ${Math.floor(1000 + rnd() * 8999)}`;
    contacts.push(await db.insert('contacts', {
      id: id('ct'), company_id: co.id, first_name: f, last_name: l, email_enc: encField(dek, email), email_bidx: blindIndex(dek, email), phone_enc: encField(dek, phone),
      title: pick(TITLES), status, source: pick(SOURCES), owner_id: pick(users).id, tags: JSON.stringify(rnd() > 0.6 ? [pick(['vip', 'decision-maker', 'renewal', 'enterprise', 'pilot'])] : []),
      consent_marketing: rnd() > 0.4 ? 1 : 0, consent_at: iso(100), created_at: iso(120 - i), updated_at: iso(Math.floor(rnd() * 30)),
    }));
  }

  // Activities
  for (const c of contacts) {
    const n = 1 + Math.floor(rnd() * 4);
    const mood = c.status === 'churned' ? 'negative' : rnd() > 0.7 ? 'negative' : rnd() > 0.45 ? 'positive' : 'neutral';
    let last = null;
    for (let k = 0; k < n; k++) {
      const days = Math.floor(rnd() * (c.status === 'churned' ? 120 : 55)) + (k === 0 && rnd() > 0.75 ? 40 : 0);
      const type = pick(['call', 'email', 'meeting', 'note']);
      const body = pick(NOTES[k === 0 ? mood : pick(['neutral', mood])]);
      const at = iso(days, 9 + Math.floor(rnd() * 8));
      await db.insert('activities', { id: id('ac'), type, subject: { call: 'Call', email: 'Email exchange', meeting: 'Meeting', note: 'Note' }[type] + ` with ${c.first_name}`, body_enc: encField(dek, body), contact_id: c.id, sentiment: sentiment(body), user_id: c.owner_id, occurred_at: at, created_at: at });
      if (!last || at > last) last = at;
    }
    await db.update('contacts', c.id, { last_contacted_at: last });
  }

  // Deals
  const PRODUCTS = { PKR: ['Rooftop Solar 50kW', 'Hybrid Inverter Upgrade', 'Net-Metering Package', 'Industrial Solar 250kW', 'Battery Storage 100kWh', 'O&M Annual Contract'], USD: ['Annual Platform License', 'Analytics Add-on', 'Data Migration Project', 'Enterprise Expansion', 'Premium Support', 'Fleet Tracking Rollout'] };
  for (let i = 0; i < nDeals; i++) {
    const c = contacts[i % contacts.length];
    const stage = i < 3 ? 'won' : pick(['qualification', 'discovery', 'discovery', 'proposal', 'proposal', 'negotiation', 'won', 'lost']);
    const amount = Math.round((0.5 + rnd() * 4.5) * amountScale / 100) * 100;
    const closeIn = stage === 'won' || stage === 'lost' ? -Math.floor(rnd() * 150) : Math.floor(rnd() * 75) - 12;
    const d = await db.insert('deals', {
      id: id('dl'), title: `${pick(PRODUCTS[currency] || PRODUCTS.USD)} — ${cos.find((x) => x.id === c.company_id).name}`, contact_id: c.id, company_id: c.company_id,
      amount, stage, close_date: iso(-closeIn), owner_id: c.owner_id, created_at: iso(90), updated_at: iso(Math.floor(rnd() * 20)),
      closed_at: ['won', 'lost'].includes(stage) ? iso(Math.floor(rnd() * 150)) : null,
    });
    if (!['won', 'lost'].includes(stage) && rnd() > 0.35) {
      await db.insert('tasks', { id: id('tk'), title: pick(['Send revised proposal', 'Book technical walkthrough', 'Confirm budget with CFO', 'Share case study', 'Follow up on contract', 'Schedule site survey']), due_date: iso(Math.floor(rnd() * 14) - 5, 17), priority: pick(['low', 'medium', 'high']), status: 'open', contact_id: c.id, deal_id: d.id, assignee_id: c.owner_id, source: 'manual', created_at: iso(10) });
    }
  }
  for (let i = 0; i < 4; i++) await db.insert('tasks', { id: id('tk'), title: pick(['Update account plan', 'Clean up duplicate contacts', 'Prepare monthly pipeline review', 'Call back about renewal']), due_date: iso(-i * 3, 17), priority: 'medium', status: i === 3 ? 'done' : 'open', assignee_id: users[0].id, created_at: iso(5) });

  await refreshAllInsights(db, dek);
  await run("INSERT INTO audit_logs (tenant_id, actor_type, actor_label, action, created_at) VALUES (?,?,?,?,?)", tid, 'system', 'seed', 'workspace.created', iso(210));
  // AI usage + security telemetry history
  for (let i = 0; i < 40; i++) await run('INSERT INTO ai_usage (tenant_id, user_id, feature, provider, created_at) VALUES (?,?,?,?,?)', tid, pick(users).id, pick(['copilot', 'summarize', 'draft_email', 'contact_brief', 'nl_search']), 'local', iso(Math.floor(rnd() * 14)));
  for (let i = 0; i < 25; i++) await run('INSERT INTO security_events (tenant_id, realm, type, ip, created_at) VALUES (?,?,?,?,?)', tid, 'tenant', rnd() > 0.15 ? 'login_success' : 'login_failed', `39.${Math.floor(rnd() * 255)}.${Math.floor(rnd() * 255)}.${Math.floor(rnd() * 255)}`, iso(Math.floor(rnd() * 13)));
  return tid;
}

export async function seed({ reset = false } = {}) {
  await initDb();
  if (reset) await resetDb();
  if (await one('SELECT 1 FROM provider_admins LIMIT 1')) return;
  await run('INSERT INTO provider_admins (id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)', id('pa'), DEMO.provider.email, 'Platform Admin', hashPassword(DEMO.provider.password), new Date().toISOString());

  const margalla = await buildTenant({
    name: 'Margalla Solar', slug: 'margalla', plan: 'growth', currency: 'PKR', industry: 'Renewable Energy', country: 'Pakistan', amountScale: 1_800_000,
    owner: { email: 'sara@margalla.demo', name: 'Sara Malik', role: 'owner' },
    extraUsers: [{ email: 'ahmed@margalla.demo', name: 'Ahmed Raza', role: 'manager' }, { email: 'hina@margalla.demo', name: 'Hina Javed', role: 'sales' }, { email: 'viewer@margalla.demo', name: 'Audit Viewer', role: 'viewer' }],
    companies: [['Potohar Textiles', 'potohartextiles.pk', 'Manufacturing', '501-1000', 'Rawalpindi'], ['Blue Area Towers', 'blueareatowers.pk', 'Real Estate', '51-200', 'Islamabad'], ['Kohsar Foods', 'kohsarfoods.pk', 'FMCG', '201-500', 'Lahore'], ['Faisal Cold Chain', 'faisalcold.pk', 'Logistics', '51-200', 'Faisalabad'], ['Capital Hospitals', 'capitalhospitals.pk', 'Healthcare', '1000+', 'Islamabad'], ['Rawal Schools Network', 'rawalschools.edu.pk', 'Education', '201-500', 'Rawalpindi'], ['Sialkot Sports Co', 'sialkotsports.pk', 'Manufacturing', '201-500', 'Sialkot'], ['Hilltop Resorts', 'hilltopresorts.pk', 'Hospitality', '51-200', 'Murree']],
    nContacts: 32, nDeals: 22,
  });
  await buildTenant({
    name: 'Nimbus Analytics', slug: 'nimbus', plan: 'enterprise', currency: 'USD', industry: 'SaaS', country: 'United Kingdom', amountScale: 24_000,
    owner: { email: 'owner@nimbus.demo', name: 'Laura Bennett', role: 'owner' }, extraUsers: [{ email: 'rep@nimbus.demo', name: 'Marcus Novak', role: 'sales' }],
    companies: [['Brightline Retail', 'brightline.co.uk', 'Retail', '1000+', 'London'], ['Harbor Insurance', 'harborins.com', 'Insurance', '501-1000', 'Leeds'], ['Vela Mobility', 'velamobility.io', 'Transport', '51-200', 'Berlin'], ['Orchid Health', 'orchidhealth.com', 'Healthcare', '201-500', 'Dublin']],
    nContacts: 18, nDeals: 12,
  });
  await buildTenant({
    name: 'Indus Freight', slug: 'indus', plan: 'starter', currency: 'USD', industry: 'Logistics', country: 'Pakistan', amountScale: 8_000,
    owner: { email: 'owner@indus.demo', name: 'Kamran Shah', role: 'owner' },
    companies: [['Karachi Port Traders', 'kpt-traders.com', 'Trading', '51-200', 'Karachi'], ['Gwadar Marine', 'gwadarmarine.com', 'Shipping', '201-500', 'Gwadar']],
    nContacts: 8, nDeals: 5,
  });
  await buildTenant({
    name: 'Saffron Hospitality', slug: 'saffron', plan: 'starter', currency: 'AED', industry: 'Hospitality', country: 'UAE', amountScale: 15_000, status: 'suspended',
    owner: { email: 'owner@saffron.demo', name: 'Aisha Haddad', role: 'owner' },
    companies: [['Marina Suites', 'marinasuites.ae', 'Hospitality', '51-200', 'Dubai']], nContacts: 4, nDeals: 2,
  });

  // A pending provider support request for the demo
  await run("INSERT INTO support_access (id, tenant_id, requested_by, requested_by_label, reason, duration_min, status, created_at) VALUES (?,?,?,?,?,?,?,?)",
    id('sa'), margalla, 'seed', DEMO.provider.email, 'Investigating a reported issue with the pipeline board not saving stage changes (ticket #1042).', 60, 'pending', new Date().toISOString());
  console.log(`Seeded demo data.\n  Provider console: ${DEMO.provider.email} / ${DEMO.provider.password}\n  Client app: workspace "margalla", sara@margalla.demo / ${DEMO.tenantPassword}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  await seed({ reset: process.argv.includes('--reset') });
  await closeDb();
}
