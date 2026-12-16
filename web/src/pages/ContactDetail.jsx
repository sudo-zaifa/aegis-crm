import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Sparkles, Mail, Pencil, Phone, Users as UsersIcon, StickyNote, Trash2, Download, ShieldOff } from 'lucide-react';
import { api } from '../lib/api.js';
import { ago, cap, date, dateTime, money } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Badge, Score, Avatar, AiNote, Markdown, Modal, useToast, PrivacyMark } from '../components/ui.jsx';
import { EmailDraftModal, NotesSummarizer } from '../components/AiTools.jsx';
import { ContactForm } from './Contacts.jsx';
import { useMe } from '../App.jsx';

const ICON = { call: Phone, email: Mail, meeting: UsersIcon, note: StickyNote };
const sentColor = (s) => (s > 0.25 ? 'var(--ok)' : s < -0.25 ? 'var(--risk)' : '#B5BFBD');

function LogActivity({ contactId, onDone }) {
  const [f, setF] = useState({ type: 'call', subject: '', body: '' });
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.post('/activities', { ...f, contact_id: contactId }); setF({ type: f.type, subject: '', body: '' }); toast('Activity logged — score updated'); onDone(); }
    catch (ex) { toast(ex.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="panel-b" style={{ borderBottom: '1px solid var(--line-2)' }}>
      <div className="btn-row" style={{ marginBottom: 8 }}>
        {['call', 'email', 'meeting', 'note'].map((t) => <button type="button" key={t} className={`btn sm ${f.type === t ? 'primary' : ''}`} onClick={() => setF({ ...f, type: t })}>{cap(t)}</button>)}
      </div>
      <input className="input" placeholder="Subject (optional)" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} style={{ marginBottom: 8 }} aria-label="Subject" />
      <textarea className="input" rows={3} placeholder="What happened? Notes are encrypted and analysed for sentiment." value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} aria-label="Notes" />
      <div className="btn-row" style={{ marginTop: 8, justifyContent: 'flex-end' }}><button className="btn primary sm" disabled={busy || (!f.body && !f.subject)}>Log {f.type}</button></div>
    </form>
  );
}

export default function ContactDetail() {
  const { id } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const toast = useToast();
  const { data: c, error, loading, reload } = useLoad(() => api.get(`/contacts/${id}`), [id]);
  const [brief, setBrief] = useState(null);
  const [briefBusy, setBriefBusy] = useState(false);
  const [modal, setModal] = useState(null);
  if (loading && !c) return <div className="content"><Loading /></div>;
  if (error) return <div className="content"><ErrorBox error={error} /><Link to="/app/contacts">Back to contacts</Link></div>;

  const canWrite = !me.readOnly && me.user.role !== 'viewer';
  const isAdmin = ['owner', 'admin'].includes(me.user.role) && !me.readOnly;
  const canDelete = ['owner', 'admin', 'manager'].includes(me.user.role) && !me.readOnly;
  const cur = me.tenant.currency;

  const getBrief = async () => {
    setBriefBusy(true);
    try { setBrief(await api.post(`/ai/contacts/${id}/brief`)); reload(); } catch (e) { toast(e.message, 'err'); } finally { setBriefBusy(false); }
  };
  const dsr = async (type) => {
    try {
      const r = await api.post(`/workspace/dsr/${type}/${id}`);
      if (type === 'access') {
        const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `data-access-${c.first_name}-${c.last_name}.json` });
        a.click(); URL.revokeObjectURL(a.href); toast('Data access export downloaded and logged');
      } else { toast('Contact erased and request logged'); nav('/app/contacts'); }
    } catch (e) { toast(e.message, 'err'); }
    setModal(null);
  };
  const remove = async () => { try { await api.del(`/contacts/${id}`); toast('Contact deleted'); nav('/app/contacts'); } catch (e) { toast(e.message, 'err'); } };

  return (
    <div className="content">
      <Link to="/app/contacts" className="btn ghost sm" style={{ marginBottom: 10, paddingLeft: 0 }}><ArrowLeft size={15} /> Contacts</Link>
      <div className="page-head">
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <Avatar name={c.name} />
          <div>
            <h1>{c.name}</h1>
            <p>{c.title || 'No title'}{c.company && <> at <Link to={`/app/companies/${c.company_id}`}>{c.company}</Link></>} · <Badge kind={c.status}>{cap(c.status)}</Badge></p>
          </div>
        </div>
        <div className="btn-row">
          {canWrite && <button className="btn ai" onClick={getBrief} disabled={briefBusy}>{briefBusy ? <span className="spinner" /> : <Sparkles size={15} />} Pre-call brief</button>}
          {canWrite && <button className="btn" onClick={() => setModal('email')}><Mail size={15} /> Draft email</button>}
          {canWrite && <button className="btn" onClick={() => setModal('edit')}><Pencil size={15} /> Edit</button>}
        </div>
      </div>

      <div className="cols">
        <div className="stack">
          {brief && <AiNote title="Pre-call brief" ai={brief._ai}><Markdown text={brief.brief} /></AiNote>}
          <section className="panel">
            <div className="panel-h"><h2>Timeline</h2><span className="muted">{c.activities.length} interactions</span></div>
            {canWrite && <LogActivity contactId={c.id} onDone={reload} />}
            <div className="panel-b" style={{ paddingTop: 4 }}>
              {c.activities.length ? (
                <ul className="timeline">
                  {c.activities.map((a) => { const I = ICON[a.type] || StickyNote; return (
                    <li key={a.id}><span className="ico"><I size={14} /></span>
                      <div><div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{a.subject}</b><span className="meta">{dateTime(a.occurred_at)}</span></div>
                        <div className="meta"><span className="sent-dot" style={{ background: sentColor(a.sentiment) }} />{a.sentiment > 0.25 ? 'Positive' : a.sentiment < -0.25 ? 'Negative' : 'Neutral'} tone</div>
                        {a.body && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>}</div></li>); })}
                </ul>
              ) : <p className="muted" style={{ paddingTop: 12 }}>No interactions logged yet.</p>}
            </div>
          </section>
          {canWrite && (
            <section className="panel"><div className="panel-h"><h2>Turn meeting notes into tasks</h2></div><div className="panel-b"><NotesSummarizer contactId={c.id} onTasksCreated={reload} compact /></div></section>
          )}
        </div>

        <div className="stack">
          <section className="panel">
            <div className="panel-h"><h2>Details</h2><PrivacyMark /></div>
            <dl className="kv panel-b">
              <dt>Email</dt><dd>{c.email ? (me.readOnly ? c.email : <a href={`mailto:${c.email}`}>{c.email}</a>) : '—'}</dd>
              <dt>Phone</dt><dd>{c.phone || '—'}</dd>
              <dt>Source</dt><dd>{c.source || '—'}</dd>
              <dt>Last contact</dt><dd>{ago(c.last_contacted_at)}</dd>
              <dt>Marketing</dt><dd>{c.consent_marketing ? `Consented ${date(c.consent_at)}` : 'No consent recorded'}</dd>
              <dt>Tags</dt><dd>{c.tags.length ? c.tags.map((t) => <Badge key={t}>{t}</Badge>).reduce((a, b) => [a, ' ', b]) : '—'}</dd>
              <dt>Added</dt><dd>{date(c.created_at)}</dd>
            </dl>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Lead score</h2><Score value={c.lead_score} /></div>
            <div className="panel-b">
              <p className="muted" style={{ fontSize: 13 }}>Calculated on the Aegis server from title, engagement, sentiment and deal history. Each factor is listed so you can check the reasoning.</p>
              {c.score_reasons.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0', borderTop: '1px solid var(--line-2)', fontSize: 13.5 }}>
                  <span>{r.why}</span><b style={{ color: r.pts > 0 ? 'var(--ok)' : 'var(--risk)' }}>{r.pts > 0 ? '+' : ''}{r.pts}</b>
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Deals</h2><Link to="/app/deals">Pipeline</Link></div>
            <div className="rows">
              {c.deals.map((d) => <div className="row" key={d.id}><div className="grow"><Link to={`/app/deals?open=${d.id}`} style={{ fontWeight: 600, color: 'var(--ink)' }}>{d.title}</Link><div className="muted" style={{ fontSize: 12.5 }}>{cap(d.stage)} · {d.probability ?? '—'}% likely</div></div><b className="num">{money(d.amount, cur, true)}</b></div>)}
              {!c.deals.length && <div className="panel-b muted">No deals with this contact.</div>}
            </div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Tasks</h2></div>
            <div className="rows">
              {c.tasks.map((t) => <div className="row" key={t.id}><div className="grow" style={{ textDecoration: t.status === 'done' ? 'line-through' : 'none' }}>{t.title}{t.source === 'ai' && <> <Badge kind="ai">AI</Badge></>}</div><span className="muted" style={{ fontSize: 12.5 }}>{t.due_date ? date(t.due_date, { month: 'short', day: 'numeric' }) : ''}</span></div>)}
              {!c.tasks.length && <div className="panel-b muted">No tasks.</div>}
            </div>
          </section>

          {(isAdmin || canDelete) && (
            <section className="panel">
              <div className="panel-h"><h2>Personal data</h2></div>
              <div className="panel-b btn-row">
                {isAdmin && <button className="btn sm" onClick={() => dsr('access')}><Download size={14} /> Export their data</button>}
                {isAdmin && <button className="btn sm danger" onClick={() => setModal('erase')}><ShieldOff size={14} /> Erase on request</button>}
                {canDelete && <button className="btn sm danger" onClick={() => setModal('delete')}><Trash2 size={14} /> Delete contact</button>}
              </div>
            </section>
          )}
        </div>
      </div>

      {modal === 'edit' && <ContactForm initial={c} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Changes saved'); reload(); }} />}
      {modal === 'email' && <EmailDraftModal contact={c} onClose={() => setModal(null)} />}
      {modal === 'erase' && (
        <Modal title={`Erase ${c.name}?`} onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn danger solid" onClick={() => dsr('erase')}>Erase permanently</button></>}>
          <p>This handles a right-to-erasure request. The contact and all their activity notes are permanently deleted, and deals and tasks are kept without the link to them.</p>
          <p className="muted">The privacy request log keeps only “{c.first_name} {c.last_name?.[0]}. (erased)” and the date, as evidence the request was fulfilled.</p>
        </Modal>
      )}
      {modal === 'delete' && (
        <Modal title={`Delete ${c.name}?`} onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn danger solid" onClick={remove}>Delete contact</button></>}>
          <p>The contact and their timeline will be removed. This cannot be undone.</p>
        </Modal>
      )}
    </div>
  );
}
