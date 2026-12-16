import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { date } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Badge, useToast, Empty } from '../components/ui.jsx';
import { useMe } from '../App.jsx';

export default function Tasks() {
  const me = useMe();
  const toast = useToast();
  const [view, setView] = useState('open');
  const [mine, setMine] = useState(false);
  const [f, setF] = useState({ title: '', due_date: '', priority: 'medium' });
  const { data, loading, error, reload, setData } = useLoad(() => api.get(`/tasks?${new URLSearchParams({ status: view === 'all' ? '' : view, ...(mine ? { mine: 1 } : {}) })}`), [view, mine]);
  const canWrite = !me.readOnly && me.user.role !== 'viewer';
  const now = Date.now();

  const add = async (e) => {
    e.preventDefault();
    try { await api.post('/tasks', { ...f, due_date: f.due_date || null }); setF({ title: '', due_date: '', priority: 'medium' }); toast('Task added'); reload(); } catch (ex) { toast(ex.message, 'err'); }
  };
  const toggle = async (t) => {
    const status = t.status === 'done' ? 'open' : 'done';
    setData((xs) => xs.map((x) => x.id === t.id ? { ...x, status } : x));
    try { await api.patch(`/tasks/${t.id}`, { status }); if (status === 'done') toast('Task completed'); } catch (e) { toast(e.message, 'err'); reload(); }
  };
  const remove = async (t) => { try { await api.del(`/tasks/${t.id}`); reload(); } catch (e) { toast(e.message, 'err'); } };

  return (
    <div className="content" style={{ maxWidth: 980 }}>
      <div className="page-head"><div><h1>Tasks</h1><p>Follow-ups for your team. Tasks marked AI came from meeting-note summaries.</p></div></div>
      {canWrite && (
        <form className="panel panel-b btn-row" onSubmit={add} style={{ marginBottom: 14 }}>
          <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="Add a task, e.g. Send revised quote to Kohsar Foods" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Task title" />
          <input className="input" type="date" style={{ width: 160 }} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} aria-label="Due date" />
          <select className="input" style={{ width: 120 }} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} aria-label="Priority"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
          <button className="btn primary" disabled={!f.title.trim()}><Plus size={15} /> Add task</button>
        </form>
      )}
      <div className="tabs">
        {[['open', 'Open'], ['done', 'Completed'], ['all', 'All']].map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}
        {!me.readOnly && <label className="check" style={{ marginLeft: 'auto', alignSelf: 'center' }}><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine</label>}
      </div>
      <ErrorBox error={error} />
      <div className="panel">
        {loading && !data ? <Loading /> : !data.length ? <Empty title={view === 'done' ? 'Nothing completed yet' : 'You are all caught up'}>{view === 'open' ? 'Add a task above or create them from meeting notes in AI Studio.' : ''}</Empty> : (
          <div className="rows">
            {data.map((t) => {
              const overdue = t.status === 'open' && t.due_date && new Date(t.due_date).getTime() < now;
              return (
                <div className="row" key={t.id}>
                  <input type="checkbox" checked={t.status === 'done'} onChange={() => toggle(t)} disabled={!canWrite} aria-label={`Mark ${t.title} ${t.status === 'done' ? 'open' : 'done'}`} style={{ width: 17, height: 17, accentColor: 'var(--accent)' }} />
                  <div className="grow">
                    <div style={{ textDecoration: t.status === 'done' ? 'line-through' : 'none', fontWeight: 500 }}>{t.title} {t.source === 'ai' && <Badge kind="ai">AI</Badge>}</div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      {t.contact && <Link to={`/app/contacts/${t.contact_id}`}>{t.contact}</Link>}{t.contact && t.deal && ' · '}{t.deal && <Link to={`/app/deals?open=${t.deal_id}`}>{t.deal}</Link>}
                    </div>
                  </div>
                  <Badge kind={t.priority}>{t.priority}</Badge>
                  <span style={{ fontSize: 13, minWidth: 90, textAlign: 'right', color: overdue ? 'var(--risk)' : 'var(--ink-3)', fontWeight: overdue ? 600 : 400 }}>{t.due_date ? `${overdue ? 'Overdue · ' : ''}${date(t.due_date, { month: 'short', day: 'numeric' })}` : 'No date'}</span>
                  {canWrite && <button className="btn ghost sm" onClick={() => remove(t)} aria-label="Delete task"><Trash2 size={14} /></button>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
