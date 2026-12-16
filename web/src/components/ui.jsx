import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, Sparkles, Server, Cloud } from 'lucide-react';
import { initials, grade } from '../lib/format.js';

// ---------- Toasts ----------
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind === 'err' ? 'err' : ''}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- Data loading ----------
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const fnRef = useRef(fn); fnRef.current = fn;
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    return fnRef.current().then((data) => setState({ data, error: null, loading: false }), (error) => setState({ data: null, error, loading: false }));
  }, []);
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

export function Loading({ label = 'Loading' }) {
  return <div className="loading"><span className="spinner" /> <span style={{ marginLeft: 8 }}>{label}…</span></div>;
}
export function ErrorBox({ error }) {
  return error ? <div className="alert">{error.message || String(error)}</div> : null;
}
export function Empty({ title, children, action }) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p>{action}</div>;
}

// ---------- Overlays ----------
function useEscape(onClose) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
}
export function Modal({ title, onClose, children, footer, wide }) {
  useEscape(onClose);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-h"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>
  );
}
export function Drawer({ onClose, children, label }) {
  useEscape(onClose);
  return (
    <div className="overlay drawer-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={label}>{children}</aside>
    </div>
  );
}

// ---------- Atoms ----------
export const Badge = ({ kind, children }) => <span className={`badge ${kind || ''}`}>{children}</span>;
export const Score = ({ value }) => <span className={`score ${grade(value)}`} title={`Lead score ${value ?? '—'}/100`}>{value ?? '—'}</span>;
export const Avatar = ({ name }) => <span className="avatar" aria-hidden="true">{initials(name)}</span>;
export function Person({ name, sub }) {
  return <div className="person"><Avatar name={name} /><div style={{ minWidth: 0 }}><div className="n ellipsis">{name}</div>{sub && <div className="t ellipsis">{sub}</div>}</div></div>;
}

export function Provenance({ ai }) {
  if (!ai) return null;
  if (ai.egress) {
    return <span className="provenance ext" title="Sent to an external model after personal data was replaced with tokens"><Cloud size={12} /> External model · {ai.redactions} item{ai.redactions === 1 ? '' : 's'} redacted</span>;
  }
  return <span className="provenance" title="Generated on the Aegis server; no data left the platform"><Server size={12} /> Processed on server{ai.fallback ? ' (fallback)' : ''}</span>;
}

export function AiNote({ title, children, ai, action }) {
  return (
    <div className="margin-note">
      <h4><Sparkles size={14} /> {title}</h4>
      <div>{children}</div>
      {(ai || action) && <div className="btn-row" style={{ marginTop: 8, justifyContent: 'space-between' }}><Provenance ai={ai} />{action}</div>}
    </div>
  );
}

export const PrivacyMark = ({ children = 'Encrypted at rest' }) => <span className="provenance"><ShieldCheck size={12} /> {children}</span>;

// ---------- Minimal, safe markdown (bold, italic, lists, paragraphs) ----------
function inline(text, key) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    parts.push(t.startsWith('**') ? <strong key={`${key}-${i++}`}>{t.slice(2, -2)}</strong> : <em key={`${key}-${i++}`}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
export function Markdown({ text = '' }) {
  const blocks = [];
  let list = null;
  String(text).split('\n').forEach((line, idx) => {
    const ul = line.match(/^\s*(?:[-*•])\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      const type = ul ? 'ul' : 'ol';
      if (!list || list.type !== type) { list = { type, items: [] }; blocks.push(list); }
      list.items.push((ul || ol)[1]);
    } else {
      list = null;
      if (line.trim()) blocks.push({ type: 'p', text: line.replace(/^#+\s*/, '') });
    }
  });
  return (
    <div className="md">
      {blocks.map((b, i) => b.type === 'p' ? <p key={i}>{inline(b.text, i)}</p>
        : b.type === 'ul' ? <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it, `${i}-${j}`)}</li>)}</ul>
          : <ol key={i}>{b.items.map((it, j) => <li key={j}>{inline(it, `${i}-${j}`)}</li>)}</ol>)}
    </div>
  );
}

export function Field({ label, hint, children }) {
  return <div className="field"><label>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>;
}

export function Meter({ value, max }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return <div className={`meter ${pct >= 100 ? 'full' : pct >= 80 ? 'warn' : ''}`} role="meter" aria-valuenow={value} aria-valuemax={max}><i style={{ width: `${pct}%` }} /></div>;
}

export function useForm(initial) {
  const [v, setV] = useState(initial);
  const bind = (k, type) => type === 'checkbox'
    ? { checked: !!v[k], onChange: (e) => setV((s) => ({ ...s, [k]: e.target.checked })) }
    : { value: v[k] ?? '', onChange: (e) => setV((s) => ({ ...s, [k]: e.target.value })) };
  return [v, setV, bind];
}
