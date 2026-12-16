export function money(n, currency = 'USD', compact = false) {
  const v = Number(n || 0);
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0, notation: compact ? 'compact' : 'standard' }).format(v);
  } catch { return `${currency} ${Math.round(v).toLocaleString()}`; }
}
export const num = (n) => Number(n || 0).toLocaleString('en-US');
export function date(iso, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', opts);
}
export function dateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function ago(iso) {
  if (!iso) return 'never';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  const fut = s < 0, a = Math.abs(s);
  const [v, u] = a < 60 ? [a, 'second'] : a < 3600 ? [a / 60, 'minute'] : a < 86400 ? [a / 3600, 'hour'] : a < 2592000 ? [a / 86400, 'day'] : [a / 2592000, 'month'];
  const n = Math.floor(v);
  if (u === 'second') return fut ? 'in a moment' : 'just now';
  return fut ? `in ${n} ${u}${n > 1 ? 's' : ''}` : `${n} ${u}${n > 1 ? 's' : ''} ago`;
}
export const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
export const grade = (s) => (s == null ? 'd' : s >= 75 ? 'a' : s >= 55 ? 'b' : s >= 35 ? 'c' : 'd');
export const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
export const toInputDate = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');
