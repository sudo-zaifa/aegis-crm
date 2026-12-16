import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, X, Sparkles, Mail, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { money, cap, date, toInputDate, dateTime } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Modal, Field, useToast, Drawer, Badge, AiNote, Person } from '../components/ui.jsx';
import { EmailDraftModal, NotesSummarizer } from '../components/AiTools.jsx';
import { useMe } from '../App.jsx';

const STAGES = ['qualification', 'discovery', 'proposal', 'negotiation', 'won', 'lost'];

function DealForm({ initial, onClose, onSaved }) {
  const [f, setF] = useState({ title: '', amount: '', stage: 'qualification', contact_id: '', ...initial, close_date: toInputDate(initial?.close_date) });
  const [err, setErr] = useState('');
  const { data: contacts } = useLoad(() => api.get('/contacts?sort=name'));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const body = { title: f.title, amount: f.amount, stage: f.stage, close_date: f.close_date || null, contact_id: f.contact_id || null };
      onSaved(initial?.id ? await api.patch(`/deals/${initial.id}`, body) : await api.post('/deals', body));
    } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={initial?.id ? 'Edit deal' : 'New deal'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>{initial?.id ? 'Save changes' : 'Create deal'}</button></>}>
      {err && <div className="alert">{err}</div>}
      <Field label="Deal name"><input className="input" value={f.title} onChange={set('title')} autoFocus placeholder="e.g. Rooftop Solar 50kW — Kohsar Foods" /></Field>
      <div className="grid2">
        <Field label="Value"><input className="input" type="number" min="0" value={f.amount} onChange={set('amount')} /></Field>
        <Field label="Expected close"><input className="input" type="date" value={f.close_date} onChange={set('close_date')} /></Field>
        <Field label="Stage"><select className="input" value={f.stage} onChange={set('stage')}>{STAGES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}</select></Field>
        <Field label="Main contact"><select className="input" value={f.contact_id || ''} onChange={set('contact_id')}><option value="">None</option>{contacts?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.company ? ` (${c.company})` : ''}</option>)}</select></Field>
      </div>
    </Modal>
  );
}

function DealDrawer({ id, onClose, onChanged, currency, canWrite, canDelete }) {
  const { data: d, loading, error, reload } = useLoad(() => api.get(`/deals/${id}`), [id]);
  const [modal, setModal] = useState(null);
  const toast = useToast();
  const move = async (stage) => { try { await api.patch(`/deals/${id}`, { stage }); toast(`Moved to ${cap(stage)}`); reload(); onChanged(); } catch (e) { toast(e.message, 'err'); } };
  const reassess = async () => { try { await api.post(`/ai/deals/${id}/assess`); reload(); onChanged(); toast('Risk reassessed'); } catch (e) { toast(e.message, 'err'); } };
  const remove = async () => { try { await api.del(`/deals/${id}`); toast('Deal deleted'); onChanged(); onClose(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <Drawer onClose={onClose} label="Deal">
      <div className="modal-h"><h2 style={{ paddingRight: 10 }}>{d?.title || 'Deal'}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
      <div className="modal-b">
        {loading && !d ? <Loading /> : error ? <ErrorBox error={error} /> : (
          <div className="stack">
            <div className="ledger">
              <div><div className="k">Value</div><div className="v">{money(d.amount, currency, true)}</div></div>
              <div><div className="k">Win probability</div><div className="v ai">{d.probability ?? '—'}%</div></div>
              <div><div className="k">Close date</div><div className="v" style={{ fontSize: 17 }}>{date(d.close_date)}</div></div>
            </div>
            {canWrite && <div className="btn-row">{STAGES.map((s) => <button key={s} className={`btn sm ${d.stage === s ? 'primary' : ''}`} onClick={() => d.stage !== s && move(s)}>{cap(s)}</button>)}</div>}
            {d.ai_risk && (
              <AiNote title={`Risk: ${d.ai_risk.level}`} ai={{ egress: false }} action={canWrite && <button className="btn sm" onClick={reassess}>Reassess</button>}>
                {d.ai_next_action && <p><b>Next best action:</b> {d.ai_next_action}</p>}
                <ul style={{ margin: 0, paddingLeft: 18 }}>{d.ai_risk.reasons.map((r, i) => <li key={i}>{r.why}{r.pts ? <span className="muted"> ({r.pts > 0 ? '+' : ''}{r.pts})</span> : null}</li>)}</ul>
              </AiNote>
            )}
            {d.contact && <div className="panel panel-b" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><Link to={`/app/contacts/${d.contact.id}`} style={{ color: 'inherit' }}><Person name={d.contact.name} sub={`${d.contact.title || ''}${d.company ? ` · ${d.company}` : ''}`} /></Link>{canWrite && <button className="btn sm" onClick={() => setModal('email')}><Mail size={14} /> Draft email</button>}</div>}
            {canWrite && <div><h3 style={{ marginBottom: 8 }}><Sparkles size={14} style={{ verticalAlign: -2, color: 'var(--ai)' }} /> Notes to tasks</h3><NotesSummarizer contactId={d.contact?.id} dealId={d.id} onTasksCreated={() => { reload(); onChanged(); }} compact /></div>}
            <div><h3 style={{ marginBottom: 8 }}>Open tasks</h3>
              <div className="panel rows">{d.tasks.filter((t) => t.status === 'open').map((t) => <div className="row" key={t.id}><span className="grow">{t.title} {t.source === 'ai' && <Badge kind="ai">AI</Badge>}</span><span className="muted">{date(t.due_date, { month: 'short', day: 'numeric' })}</span></div>)}
                {!d.tasks.some((t) => t.status === 'open') && <div className="panel-b muted">No next step scheduled.</div>}</div></div>
            <div><h3 style={{ marginBottom: 8 }}>Recent activity</h3>
              <div className="panel rows">{d.activities.slice(0, 6).map((a) => <div className="row" key={a.id} style={{ alignItems: 'flex-start' }}><div className="grow"><b>{a.subject}</b><div className="muted" style={{ fontSize: 13 }}>{a.body}</div></div><span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{dateTime(a.occurred_at)}</span></div>)}
                {!d.activities.length && <div className="panel-b muted">No activity yet.</div>}</div></div>
            <div className="btn-row">
              {canWrite && <button className="btn sm" onClick={() => setModal('edit')}>Edit deal</button>}
              {canDelete && <button className="btn sm danger" onClick={() => setModal('delete')}><Trash2 size={14} /> Delete</button>}
            </div>
          </div>
        )}
      </div>
      {modal === 'email' && <EmailDraftModal contact={d.contact} dealId={d.id} onClose={() => setModal(null)} />}
      {modal === 'edit' && <DealForm initial={{ ...d, contact_id: d.contact?.id }} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); onChanged(); toast('Changes saved'); }} />}
      {modal === 'delete' && <Modal title="Delete this deal?" onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn danger solid" onClick={remove}>Delete deal</button></>}><p>“{d.title}” will be removed from the pipeline. This cannot be undone.</p></Modal>}
    </Drawer>
  );
}

export default function Deals() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const { data, loading, error, reload, setData } = useLoad(() => api.get('/deals'));
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const cur = me.tenant.currency;
  const canWrite = !me.readOnly && me.user.role !== 'viewer';
  const canDelete = ['owner', 'admin', 'manager'].includes(me.user.role) && !me.readOnly;

  const drop = async (stage) => {
    setOver(null);
    const deal = data.find((d) => d.id === drag); setDrag(null);
    if (!deal || deal.stage === stage || !canWrite) return;
    setData((ds) => ds.map((d) => d.id === deal.id ? { ...d, stage } : d));
    try { await api.patch(`/deals/${deal.id}`, { stage }); toast(`${deal.title} moved to ${cap(stage)}`); reload(); }
    catch (e) { toast(e.message, 'err'); reload(); }
  };

  return (
    <div className="content" style={{ maxWidth: 'none' }}>
      <div className="page-head">
        <div><h1>Pipeline</h1><p>Drag deals between stages. Each card's colour edge shows AI-detected risk, and the bar shows win probability.</p></div>
        {canWrite && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} /> New deal</button>}
      </div>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : (
        <div className="board">
          {STAGES.map((s) => {
            const ds = data.filter((d) => d.stage === s);
            return (
              <div key={s} className={`lane ${over === s ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)} onDrop={() => drop(s)}>
                <div className="lane-h">{s}<span>{ds.length} · {money(ds.reduce((a, d) => a + d.amount, 0), cur, true)}</span></div>
                {ds.map((d) => (
                  <div key={d.id} className={`deal-card risk-${d.ai_risk?.level || 'none'} ${drag === d.id ? 'dragging' : ''}`} draggable={canWrite}
                    onDragStart={() => setDrag(d.id)} onDragEnd={() => setDrag(null)} onClick={() => setParams({ open: d.id })} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setParams({ open: d.id })} role="button" aria-label={`${d.title}, ${money(d.amount, cur)}`}>
                    <div className="t">{d.title}</div>
                    <div className="f"><span className="ellipsis" style={{ maxWidth: '60%' }}>{d.contact || d.company || '—'}</span><b>{money(d.amount, cur, true)}</b></div>
                    {!['won', 'lost'].includes(s) && <div className="prob-bar" title={`${d.probability}% win probability`}><i style={{ width: `${d.probability ?? 0}%` }} /></div>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
      {creating && <DealForm onClose={() => setCreating(false)} onSaved={(d) => { setCreating(false); toast('Deal created'); reload(); setParams({ open: d.id }); }} />}
      {openId && <DealDrawer id={openId} currency={cur} canWrite={canWrite} canDelete={canDelete} onClose={() => setParams({})} onChanged={reload} />}
    </div>
  );
}
