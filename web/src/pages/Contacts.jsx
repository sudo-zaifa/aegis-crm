import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Plus, Sparkles, Copy, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { ago, cap } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Badge, Score, Person, Modal, Field, useToast, Empty, Provenance } from '../components/ui.jsx';
import { useMe } from '../App.jsx';

export function ContactForm({ initial, onClose, onSaved }) {
  const [f, setF] = useState({ first_name: '', last_name: '', email: '', phone: '', title: '', status: 'lead', source: '', company_id: '', tags: '', consent_marketing: false, ...initial, tags: (initial?.tags || []).join?.(', ') ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const { data: companies } = useLoad(() => api.get('/companies'));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = { ...f, company_id: f.company_id || null };
      const r = initial?.id ? await api.patch(`/contacts/${initial.id}`, body) : await api.post('/contacts', body);
      onSaved(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={initial?.id ? 'Edit contact' : 'New contact'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{initial?.id ? 'Save changes' : 'Create contact'}</button></>}>
      {err && <div className="alert">{err}</div>}
      <div className="grid2">
        <Field label="First name"><input className="input" value={f.first_name} onChange={set('first_name')} autoFocus /></Field>
        <Field label="Last name"><input className="input" value={f.last_name} onChange={set('last_name')} /></Field>
        <Field label="Email" hint="Stored encrypted"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Phone" hint="Stored encrypted"><input className="input" value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Job title"><input className="input" value={f.title} onChange={set('title')} /></Field>
        <Field label="Company">
          <select className="input" value={f.company_id || ''} onChange={set('company_id')}>
            <option value="">No company</option>
            {companies?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select className="input" value={f.status} onChange={set('status')}>{['lead', 'prospect', 'customer', 'churned'].map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select>
        </Field>
        <Field label="Source"><input className="input" value={f.source} onChange={set('source')} placeholder="Referral, Website, Event…" /></Field>
      </div>
      <Field label="Tags" hint="Separate with commas"><input className="input" value={f.tags} onChange={set('tags')} /></Field>
      <label className="check"><input type="checkbox" checked={!!f.consent_marketing} onChange={set('consent_marketing')} /> <span>This person agreed to receive marketing emails<br /><span className="muted" style={{ fontSize: 12.5 }}>The date of consent is recorded automatically.</span></span></label>
    </Modal>
  );
}

function Duplicates({ onClose }) {
  const { data, loading, error } = useLoad(() => api.get('/ai/duplicates'));
  return (
    <Modal title="Possible duplicate contacts" onClose={onClose} wide>
      <p className="muted">Matched by encrypted email fingerprint and name similarity. Review each pair before merging or deleting.</p>
      {loading ? <Loading /> : error ? <ErrorBox error={error} /> : !data.length ? <Empty title="No duplicates found">Your contact list looks clean.</Empty> : (
        <table className="table"><thead><tr><th>Contact A</th><th>Contact B</th><th>Why</th><th className="num">Confidence</th></tr></thead>
          <tbody>{data.map((p, i) => <tr key={i}><td>{p.a.name}<div className="muted">{p.a.company}</div></td><td>{p.b.name}<div className="muted">{p.b.company}</div></td><td>{p.why}</td><td className="num">{Math.round(p.confidence * 100)}%</td></tr>)}</tbody></table>
      )}
    </Modal>
  );
}

export default function Contacts() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState(params.get('sort') || 'recent');
  const [aiMode, setAiMode] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [creating, setCreating] = useState(false);
  const [dupes, setDupes] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get(`/contacts?${new URLSearchParams({ q: aiMode ? '' : q, status, sort })}`), [status, sort, aiMode]);

  useEffect(() => { if (aiMode) return; const t = setTimeout(reload, 250); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAi = async (e) => {
    e?.preventDefault();
    if (!q.trim()) return;
    try { setAiResult(await api.post('/ai/search', { q })); } catch (ex) { toast(ex.message, 'err'); }
  };
  const rows = aiMode && aiResult ? (aiResult.entity === 'contacts' ? aiResult.results : []) : data;
  const canWrite = !me.readOnly && me.user.role !== 'viewer';

  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Contacts</h1><p>Everyone your team sells to. Lead scores update automatically whenever activity is logged.</p></div>
        <div className="btn-row">
          <button className="btn" onClick={() => setDupes(true)}><Copy size={15} /> Find duplicates</button>
          {canWrite && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> New contact</button>}
        </div>
      </div>

      <form className="btn-row" style={{ marginBottom: 14 }} onSubmit={aiMode ? runAi : (e) => e.preventDefault()}>
        <div className="search-wrap">
          {aiMode ? <Sparkles size={16} color="var(--ai)" /> : <Search size={16} />}
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search contacts"
            placeholder={aiMode ? 'Try “hot leads not contacted in 30 days” and press Enter' : 'Search by name, title, tag or exact email'} />
        </div>
        <button type="button" className={`btn ${aiMode ? 'ai' : ''}`} onClick={() => { setAiMode(!aiMode); setAiResult(null); }}><Sparkles size={15} /> {aiMode ? 'AI search on' : 'Ask in plain English'}</button>
        {!aiMode && <>
          <select className="input" style={{ width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
            <option value="">All statuses</option>{['lead', 'prospect', 'customer', 'churned'].map((s) => <option key={s} value={s}>{cap(s)}</option>)}
          </select>
          <select className="input" style={{ width: 170 }} value={sort} onChange={(e) => { setSort(e.target.value); setParams({ sort: e.target.value }); }} aria-label="Sort">
            <option value="recent">Recently updated</option><option value="score">Highest score</option><option value="name">Name</option><option value="stale">Longest since contact</option>
          </select>
        </>}
      </form>

      {aiMode && aiResult && (
        <div className="margin-note" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div><b style={{ color: 'var(--ai-ink)' }}>Understood as:</b> {Object.entries(aiResult.filters).map(([k, v]) => <Badge key={k} kind="ai">{k}: {String(v)}</Badge>).reduce((a, b) => [a, ' ', b], [])}
            {aiResult.entity === 'deals' && <span> — this looks like a deals question, so see the <a href="/app/deals">pipeline</a>.</span>}
          </div>
          <div className="btn-row"><Provenance ai={{ egress: false }} /><button className="btn sm ghost" onClick={() => setAiResult(null)}><X size={14} /> Clear</button></div>
        </div>
      )}

      <ErrorBox error={error} />
      <div className="panel scroll-x">
        {loading && !rows ? <Loading /> : !rows?.length ? (
          <Empty title={q || status ? 'No contacts match' : 'No contacts yet'} action={canWrite && !q && <button className="btn primary" onClick={() => setCreating(true)}>Add your first contact</button>}>
            {q || status ? 'Try a different search or clear the filters.' : 'Add a contact to start tracking conversations and deals.'}
          </Empty>
        ) : (
          <table className="table">
            <thead><tr><th>Name</th><th>Company</th><th>Email</th><th>Status</th><th>Score</th><th>Last contact</th></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="click" onClick={() => nav(`/app/contacts/${c.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/app/contacts/${c.id}`)}>
                  <td><Person name={c.name} sub={c.title} /></td>
                  <td>{c.company || <span className="muted">—</span>}</td>
                  <td className="muted">{c.email || '—'}</td>
                  <td><Badge kind={c.status}>{cap(c.status)}</Badge></td>
                  <td><Score value={c.lead_score} /></td>
                  <td className="muted">{ago(c.last_contacted_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <ContactForm onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); toast('Contact created'); nav(`/app/contacts/${c.id}`); }} />}
      {dupes && <Duplicates onClose={() => setDupes(false)} />}
    </div>
  );
}
