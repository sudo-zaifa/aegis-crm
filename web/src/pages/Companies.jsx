import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Globe, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { money, cap } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Modal, Field, useToast, Drawer, Badge, Score, Person, Empty } from '../components/ui.jsx';
import { useMe } from '../App.jsx';

function CompanyForm({ onClose, onSaved }) {
  const [f, setF] = useState({ name: '', domain: '', industry: '', size: '', city: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { try { onSaved(await api.post('/companies', f)); } catch (e) { setErr(e.message); } };
  return (
    <Modal title="New company" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Create company</button></>}>
      {err && <div className="alert">{err}</div>}
      <Field label="Company name"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
      <div className="grid2">
        <Field label="Website domain"><input className="input" value={f.domain} onChange={set('domain')} placeholder="example.com" /></Field>
        <Field label="Industry"><input className="input" value={f.industry} onChange={set('industry')} /></Field>
        <Field label="Employees">
          <select className="input" value={f.size} onChange={set('size')}><option value="">Unknown</option>{['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'].map((s) => <option key={s}>{s}</option>)}</select>
        </Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
      </div>
    </Modal>
  );
}

function CompanyDrawer({ id, onClose, currency }) {
  const { data, loading, error } = useLoad(() => api.get(`/companies/${id}`), [id]);
  const nav = useNavigate();
  return (
    <Drawer onClose={onClose} label="Company">
      <div className="modal-h"><h2>{data?.name || 'Company'}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <div className="modal-b">
        {loading ? <Loading /> : error ? <ErrorBox error={error} /> : (
          <div className="stack">
            <dl className="kv">
              <dt>Website</dt><dd>{data.domain ? <span><Globe size={13} style={{ verticalAlign: -2 }} /> {data.domain}</span> : '—'}</dd>
              <dt>Industry</dt><dd>{data.industry || '—'}</dd><dt>Employees</dt><dd>{data.size || '—'}</dd><dt>City</dt><dd>{data.city || '—'}</dd>
            </dl>
            <div><h3 style={{ marginBottom: 8 }}>People ({data.contacts.length})</h3>
              <div className="panel rows">{data.contacts.map((c) => <div key={c.id} className="row" style={{ cursor: 'pointer' }} onClick={() => nav(`/app/contacts/${c.id}`)}><div className="grow"><Person name={c.name} sub={c.title} /></div><Badge kind={c.status}>{cap(c.status)}</Badge><Score value={c.lead_score} /></div>)}
                {!data.contacts.length && <div className="panel-b muted">No contacts yet.</div>}</div></div>
            <div><h3 style={{ marginBottom: 8 }}>Deals ({data.deals.length})</h3>
              <div className="panel rows">{data.deals.map((d) => <div key={d.id} className="row"><div className="grow"><Link to={`/app/deals?open=${d.id}`} style={{ fontWeight: 600, color: 'var(--ink)' }}>{d.title}</Link><div className="muted" style={{ fontSize: 12.5 }}>{cap(d.stage)}</div></div><b className="num">{money(d.amount, currency, true)}</b></div>)}
                {!data.deals.length && <div className="panel-b muted">No deals yet.</div>}</div></div>
          </div>
        )}
      </div>
    </Drawer>
  );
}

export default function Companies() {
  const me = useMe();
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, loading, error, reload } = useLoad(() => api.get('/companies'));
  const rows = (data || []).filter((c) => !q || `${c.name} ${c.domain} ${c.industry} ${c.city}`.toLowerCase().includes(q.toLowerCase()));
  const canWrite = !me.readOnly && me.user.role !== 'viewer';
  return (
    <div className="content">
      <div className="page-head">
        <div><h1>Companies</h1><p>The organisations your contacts work for, with their open pipeline.</p></div>
        {canWrite && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> New company</button>}
      </div>
      <input className="input" style={{ maxWidth: 360, marginBottom: 14 }} placeholder="Filter by name, industry or city" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter companies" />
      <ErrorBox error={error} />
      <div className="panel scroll-x">
        {loading && !data ? <Loading /> : !rows.length ? <Empty title="No companies found">Add a company to group contacts and deals.</Empty> : (
          <table className="table"><thead><tr><th>Company</th><th>Industry</th><th>Employees</th><th>City</th><th className="num">Contacts</th><th className="num">Pipeline</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id} className="click" tabIndex={0} onClick={() => nav(`/app/companies/${c.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/app/companies/${c.id}`)}>
                <td><b>{c.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{c.domain}</div></td><td>{c.industry || '—'}</td><td>{c.size || '—'}</td><td>{c.city || '—'}</td>
                <td className="num">{c.contacts}</td><td className="num">{money(c.pipeline, me.tenant.currency, true)}</td></tr>))}</tbody></table>
        )}
      </div>
      {creating && <CompanyForm onClose={() => setCreating(false)} onSaved={() => { setCreating(false); toast('Company created'); reload(); }} />}
      {id && <CompanyDrawer id={id} currency={me.tenant.currency} onClose={() => nav('/app/companies')} />}
    </div>
  );
}
