import { useState } from 'react';
import { Sparkles, Copy, Mail, ListChecks } from 'lucide-react';
import { api } from '../lib/api.js';
import { date } from '../lib/format.js';
import { Modal, Field, Provenance, useToast, AiNote, Markdown } from './ui.jsx';

export function EmailDraftModal({ contact, dealId, onClose }) {
  const [f, setF] = useState({ purpose: 'follow_up', tone: 'professional', points: '' });
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const toast = useToast();
  const gen = async () => {
    setBusy(true); setErr('');
    try { setOut(await api.post('/ai/draft-email', { ...f, contact_id: contact?.id, deal_id: dealId })); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(`Subject: ${out.subject}\n\n${out.body}`); toast('Draft copied'); } catch { toast('Copy failed — select the text manually', 'err'); } };
  const mailto = out && contact?.email && !contact.email.includes('•') ? `mailto:${contact.email}?subject=${encodeURIComponent(out.subject)}&body=${encodeURIComponent(out.body)}` : null;
  return (
    <Modal title={`Draft an email${contact ? ` to ${contact.name}` : ''}`} onClose={onClose} wide
      footer={out ? <><button className="btn" onClick={gen} disabled={busy}>Write another version</button><button className="btn" onClick={copy}><Copy size={15} /> Copy</button>{mailto && <a className="btn primary" href={mailto}><Mail size={15} /> Open in email app</a>}</>
        : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn ai" onClick={gen} disabled={busy}>{busy ? <span className="spinner" /> : <Sparkles size={15} />} Write draft</button></>}>
      {err && <div className="alert">{err}</div>}
      <div className="grid2">
        <Field label="Purpose">
          <select className="input" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}>
            <option value="follow_up">Follow up after a conversation</option><option value="intro">Introduce yourself</option><option value="proposal">Send a proposal</option><option value="re_engage">Re-engage a quiet contact</option><option value="thank_you">Thank a new customer</option>
          </select>
        </Field>
        <Field label="Tone">
          <select className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })}><option value="professional">Professional</option><option value="friendly">Friendly</option><option value="concise">Concise</option></select>
        </Field>
      </div>
      <Field label="Points to include (optional)" hint="One per line. Recent activity with this contact is used automatically.">
        <textarea className="input" rows={3} value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} placeholder={'Offer a site survey next week\nMention the 12-month warranty'} />
      </Field>
      {out && (
        <div className="margin-note">
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Subject: {out.subject}</div>
          <textarea className="input" rows={11} value={out.body} onChange={(e) => setOut({ ...out, body: e.target.value })} aria-label="Email body" style={{ background: '#fff' }} />
          <div style={{ marginTop: 8 }}><Provenance ai={out._ai} /></div>
        </div>
      )}
    </Modal>
  );
}

// Paste notes → summary, sentiment, action items → create tasks in one click.
export function NotesSummarizer({ contactId, dealId, initialText = '', onTasksCreated, compact }) {
  const [text, setText] = useState(initialText);
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState({});
  const [err, setErr] = useState('');
  const toast = useToast();
  const run = async () => {
    setBusy(true); setErr('');
    try { const r = await api.post('/ai/summarize', { text }); setOut(r); setPicked(Object.fromEntries(r.action_items.map((_, i) => [i, true]))); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const createTasks = async () => {
    const items = out.action_items.filter((_, i) => picked[i]);
    try {
      for (const it of items) await api.post('/tasks', { title: it.title, due_date: it.due_date, priority: it.priority, contact_id: contactId, deal_id: dealId, source: 'ai' });
      toast(`${items.length} task${items.length === 1 ? '' : 's'} created`);
      setOut({ ...out, action_items: [] }); onTasksCreated?.();
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <div>
      {err && <div className="alert">{err}</div>}
      <textarea className="input" rows={compact ? 5 : 8} value={text} onChange={(e) => setText(e.target.value)} aria-label="Meeting notes"
        placeholder="Paste meeting notes or a call transcript. Aegis writes a summary, gauges the mood and turns commitments into tasks." />
      <div className="btn-row" style={{ marginTop: 8 }}><button className="btn ai" onClick={run} disabled={busy || text.trim().length < 20}>{busy ? <span className="spinner" /> : <Sparkles size={15} />} Summarise and find action items</button></div>
      {out && (
        <div style={{ marginTop: 14 }}>
          <AiNote title={`Summary · mood ${out.sentiment_label}`} ai={out._ai}>
            <Markdown text={out.summary} />
            {out.risks?.length > 0 && <div style={{ marginTop: 6 }}><b>Risks:</b> {out.risks.join('; ')}</div>}
          </AiNote>
          {out.action_items.length > 0 && (
            <div className="panel" style={{ marginTop: 10 }}>
              <div className="panel-h"><h3><ListChecks size={15} style={{ verticalAlign: -2 }} /> Action items found</h3><button className="btn sm primary" onClick={createTasks}>Create selected tasks</button></div>
              <div className="rows">
                {out.action_items.map((a, i) => (
                  <label className="row check" key={i}><input type="checkbox" checked={!!picked[i]} onChange={(e) => setPicked({ ...picked, [i]: e.target.checked })} />
                    <span className="grow">{a.title}</span><span className="muted" style={{ fontSize: 12.5 }}>{a.due_date ? `Due ${date(a.due_date, { month: 'short', day: 'numeric' })}` : 'No date'} · {a.priority}</span></label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
