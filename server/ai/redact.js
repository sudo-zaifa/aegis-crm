// Reversible pseudonymisation applied to every prompt before it leaves the server.
// Known CRM entities (people / companies) are replaced with stable tokens, and
// pattern-based PII (emails, phones, national IDs, cards, IBANs, IPs, URLs) is masked.
// The model only ever sees tokens; the response is re-hydrated server-side.

const luhn = (digits) => {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
};

const PATTERNS = [
  { type: 'EMAIL', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: 'IBAN', re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g },
  { type: 'CNIC', re: /\b\d{5}-\d{7}-\d\b/g },
  { type: 'CARD', re: /\b(?:\d[ -]?){13,19}\b/g, test: (m) => luhn(m.replace(/\D/g, '')) },
  { type: 'PHONE', re: /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)\d{3,4}[\s-]?\d{3,4}\b/g, test: (m) => m.replace(/\D/g, '').length >= 9 },
  { type: 'IP', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g },
  { type: 'URL', re: /\bhttps?:\/\/[^\s)]+/g },
];

export function createRedactor(entities = []) {
  const map = new Map(); // token -> original
  const reverse = new Map(); // original(lower) -> token
  const counters = {};
  let count = 0;

  const tokenFor = (type, original) => {
    const key = `${type}:${original.toLowerCase()}`;
    if (reverse.has(key)) return reverse.get(key);
    counters[type] = (counters[type] || 0) + 1;
    const tok = `[${type}_${counters[type]}]`;
    reverse.set(key, tok);
    map.set(tok, original);
    return tok;
  };

  // Longest names first so "Ayesha Khan" is replaced before "Ayesha".
  const ents = entities
    .filter((e) => e && e.value && String(e.value).trim().length >= 2)
    .map((e) => ({ type: e.type, value: String(e.value).trim() }))
    .sort((a, b) => b.value.length - a.value.length);

  function redact(text) {
    if (text === null || text === undefined) return text;
    let out = String(text);
    for (const p of PATTERNS) {
      out = out.replace(p.re, (m) => {
        if (/^\[[A-Z]+_\d+\]$/.test(m)) return m;
        if (p.test && !p.test(m)) return m;
        count++; return tokenFor(p.type, m);
      });
    }
    for (const e of ents) {
      const esc = e.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`\\b${esc}\\b`, 'gi'), (m) => { count++; return tokenFor(e.type, e.value); });
    }
    // Absorb capitalised name parts adjacent to a person token ("Ayesha [PERSON_1]" → one token),
    // so unknown first/last names next to a known one don't leak.
    const STOPWORDS = /^(The|A|An|And|Or|But|With|From|To|For|Of|In|On|At|By|Mr|Mrs|Ms|Dr|Hi|Dear|Hello|Thanks|Call|Meeting|Email|Note|Spoke|Met|Told|Asked|She|He|They|We|I|CEO|CFO|CTO|COO|VP)$/;
    for (let pass = 0; pass < 2; pass++) {
      out = out.replace(/\b([A-Z][a-z]{1,20})\s+(\[PERSON_\d+\])/g, (m, w, tok) => {
        if (STOPWORDS.test(w)) return m;
        count++; const t = tokenFor('PERSON', `${w} ${map.get(tok)}`); return t;
      });
      out = out.replace(/(\[PERSON_\d+\])\s+([A-Z][a-z]{1,20})\b/g, (m, tok, w) => {
        if (STOPWORDS.test(w)) return m;
        count++; const t = tokenFor('PERSON', `${map.get(tok)} ${w}`); return t;
      });
    }
    return out;
  }

  function restore(text) {
    if (!text) return text;
    return String(text).replace(/\[[A-Z]+_\d+\]/g, (t) => map.get(t) ?? t);
  }

  return { redact, restore, get count() { return count; }, tokens: () => Object.fromEntries(map) };
}
