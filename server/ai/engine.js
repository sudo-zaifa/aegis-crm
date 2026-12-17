import { config } from '../lib/config.js';
import { run, one, now } from '../lib/db.js';
import { HttpError } from '../lib/http.js';
import { createRedactor } from './redact.js';

const SYSTEM = `You are Aegis, an AI assistant inside a B2B CRM. You help sales and account teams.
Privacy rules you must follow:
- Personal data has been replaced with tokens like [PERSON_1], [COMPANY_2], [EMAIL_1]. Keep tokens exactly as written; never guess the real values.
- Use only the data provided. If something is not in the data, say so plainly.
- Be concise, specific and action-oriented. Use short markdown (bold, bullet lists). No preamble.`;

export function providerFor(tenant) {
  if (!tenant.ai_enabled) return 'disabled';
  if (tenant.ai_mode === 'local') return 'local';
  const p = config.ai.provider;
  if (p === 'anthropic' && config.ai.anthropicKey) return 'anthropic';
  if (p === 'openai' && config.ai.openaiKey) return 'openai';
  return 'local';
}

export async function assertAiAllowed(tenant) {
  if (!tenant.ai_enabled) throw new HttpError(403, 'AI features are turned off for this workspace (Privacy Center → AI).');
  const plan = config.plans[tenant.plan] || config.plans.starter;
  if (await monthlyAiUsage(tenant.id) >= plan.aiCredits) throw new HttpError(402, `Monthly AI credit limit reached for the ${plan.label} plan.`);
}

export async function recordUsage(tenant, userId, feature, provider, { tin = 0, tout = 0, redactions = 0 } = {}) {
  await run('INSERT INTO ai_usage (tenant_id, user_id, feature, provider, tokens_in, tokens_out, redactions, created_at) VALUES (?,?,?,?,?,?,?,?)',
    tenant.id, userId || null, feature, provider, tin, tout, redactions, now());
}

export async function monthlyAiUsage(tenantId) {
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  return (await one('SELECT COUNT(*) n FROM ai_usage WHERE tenant_id = ? AND created_at >= ?', tenantId, start.toISOString())).n;
}

async function callAnthropic(system, prompt, maxTokens) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': config.ai.anthropicKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: config.ai.model || 'claude-sonnet-5-5', max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!r.ok) throw new Error(`Anthropic ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return { text: j.content?.map((c) => c.text || '').join('') || '', tin: j.usage?.input_tokens || 0, tout: j.usage?.output_tokens || 0 };
}

async function callOpenAI(system, prompt, maxTokens) {
  const r = await fetch(`${config.ai.openaiBaseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.ai.openaiKey}` },
    body: JSON.stringify({ model: config.ai.model || 'gpt-4o-mini', max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!r.ok) throw new Error(`OpenAI-compatible ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return { text: j.choices?.[0]?.message?.content || '', tin: j.usage?.prompt_tokens || 0, tout: j.usage?.completion_tokens || 0 };
}

/**
 * Run a generative task. `buildPrompt(redact)` must produce the prompt using the redactor
 * so personal data never reaches the model in clear text. `fallback()` is the on-server
 * implementation used when the tenant is local-only, no model is configured, or the call fails.
 */
export async function generate({ tenant, userId, feature, entities = [], buildPrompt, fallback, parse, maxTokens = 700 }) {
  await assertAiAllowed(tenant);
  const provider = providerFor(tenant);
  if (provider === 'local') {
    const out = await fallback();
    await recordUsage(tenant, userId, feature, 'local');
    return { ...out, _ai: { provider: 'local', redactions: 0, egress: false } };
  }
  // tenant.ai_redaction can be turned off only by owners and is ON by default.
  const red = createRedactor(tenant.ai_redaction ? entities : []);
  const redact = tenant.ai_redaction ? red.redact : (x) => x;
  const prompt = buildPrompt(redact);
  try {
    const call = provider === 'anthropic' ? callAnthropic : callOpenAI;
    const res = await call(SYSTEM, prompt, maxTokens);
    const restored = red.restore(res.text);
    const out = parse ? parse(restored) : { text: restored };
    await recordUsage(tenant, userId, feature, provider, { tin: res.tin, tout: res.tout, redactions: red.count });
    return { ...out, _ai: { provider, redactions: red.count, egress: true, model: config.ai.model || 'default' } };
  } catch (e) {
    console.warn(`[ai] ${provider} failed for ${feature}, using local engine:`, e.message);
    const out = await fallback();
    await recordUsage(tenant, userId, feature, 'local-fallback');
    return { ...out, _ai: { provider: 'local', fallback: true, redactions: 0, egress: false } };
  }
}

export function parseJsonBlock(text) {
  const m = String(text).match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!m) throw new Error('no JSON in model output');
  return JSON.parse(m[0]);
}
