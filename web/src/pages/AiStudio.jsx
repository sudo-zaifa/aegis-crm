import { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, EyeOff } from 'lucide-react';
import { api } from '../lib/api.js';
import { useLoad, Markdown, Provenance, Meter, Field, useToast } from '../components/ui.jsx';
import { NotesSummarizer, EmailDraftModal } from '../components/AiTools.jsx';
import { useMe } from '../App.jsx';

const SUGGESTIONS = ['Give me a briefing', 'Which deals are at risk?', "What's our forecast?", 'Who should I call today?', 'Which contacts are going cold?', 'What tasks are overdue?'];

function Copilot({ disabled }) {
  const [log, setLog] = useState([{ role: 'assistant', content: 'Ask me about your pipeline, contacts or tasks. I answer from this workspace’s live data and show where each answer was processed.' }]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [log]);
  const ask = async (question) => {
    const text = (question ?? q).trim();
    if (!text || busy) return;
    setQ(''); setBusy(true);
    const history = log.slice(1).map(({ role, content }) => ({ role, content }));
    setLog((l) => [...l, { role: 'user', content: text }]);
    try {
      const r = await api.post('/ai/copilot', { question: text, history });
      setLog((l) => [...l, { role: 'assistant', content: r.answer, ai: r._ai }]);
    } catch (e) { setLog((l) => [...l, { role: 'assistant', content: `**Couldn't answer:** ${e.message}` }]); }
    finally { setBusy(false); }
  };
  return (
    <div className="panel chat">
      <div className="chat-log" aria-live="polite">
        {log.map((m, i) => (
          <div key={i} className={`bubble ${m.role === 'user' ? 'me' : 'bot'}`}>
            {m.role === 'user' ? m.content : <><Markdown text={m.content} />{m.ai && <Provenance ai={m.ai} />}</>}
          </div>
        ))}
        {busy && <div className="bubble bot"><span className="spinner" /> Thinking…</div>}
        {log.length < 3 && <div className="chips">{SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)} disabled={disabled}>{s}</button>)}</div>}
        <div ref={end} />
      </div>
      <form className="chat-in" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={disabled ? 'Copilot is unavailable in read-only mode' : 'Ask Copilot…'} disabled={disabled} aria-label="Ask Copilot" />
        <button className="btn primary" disabled={busy || !q.trim() || disabled}><Send size={15} /> Ask</button>
      </form>
    </div>
  );
}

function RedactionPreview() {
  const [text, setText] = useState('Spoke with Ayesha Khan from Potohar Textiles (ayesha.khan@potohartextiles.pk, +92 300 1234567). CNIC 35202-1234567-1 shared for the site permit. She wants a quote by Friday.');
  const [out, setOut] = useState(null);
  const toast = useToast();
  const run = async () => { try { setOut(await api.post('/ai/redaction-preview', { text })); } catch (e) { toast(e.message, 'err'); } };
  const parts = out ? out.redacted.split(/(\[[A-Z]+_\d+\])/g) : [];
  return (
    <div className="cols-even">
      <section className="panel"><div className="panel-h"><h2>What you write</h2></div>
        <div className="panel-b"><textarea className="input" rows={7} value={text} onChange={(e) => setText(e.target.value)} aria-label="Text to redact" />
          <div className="btn-row" style={{ marginTop: 8 }}><button className="btn ai" onClick={run}><EyeOff size={15} /> Show what the model would see</button></div></div></section>
      <section className="panel"><div className="panel-h"><h2>What an external model receives</h2>{out && <span className="muted">{out.replacements} items replaced</span>}</div>
        <div className="panel-b">
          {out ? <>
            <div className="redacted-text">{parts.map((p, i) => /^\[[A-Z]+_\d+\]$/.test(p) ? <mark key={i}>{p}</mark> : p)}</div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>Names of your contacts, companies and team, plus emails, phone numbers, national ID and card numbers, IBANs, IP addresses and links, are swapped for tokens on the server. Real values are restored only in the reply shown to you.</p>
          </> : <p className="muted">Run the preview to see the redacted version. This preview never leaves the server.</p>}
        </div></section>
    </div>
  );
}

function EmailWriter() {
  const { data: contacts } = useLoad(() => api.get('/contacts?sort=score'));
  const [cid, setCid] = useState('');
  const [open, setOpen] = useState(false);
  const contact = contacts?.find((c) => c.id === cid);
  return (
    <section className="panel panel-b" style={{ maxWidth: 560 }}>
      <Field label="Who are you writing to?" hint="Aegis uses your recent activity with this person to personalise the draft.">
        <select className="input" value={cid} onChange={(e) => setCid(e.target.value)}><option value="">Choose a contact</option>{contacts?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.company ? ` — ${c.company}` : ''}</option>)}</select>
      </Field>
      <button className="btn ai" disabled={!cid} onClick={() => setOpen(true)}><Sparkles size={15} /> Start a draft</button>
      {open && contact && <EmailDraftModal contact={contact} onClose={() => setOpen(false)} />}
    </section>
  );
}

export default function AiStudio() {
  const me = useMe();
  const [tab, setTab] = useState('copilot');
  const { data: status } = useLoad(() => api.get('/ai/status'), [tab]);
  const off = status && !status.enabled;
  const ro = me.readOnly || me.user.role === 'viewer';
  return (
    <div className="content">
      <div className="page-head">
        <div><h1>AI Studio</h1><p>Copilot, note summaries, email drafting and a look at exactly what our privacy layer sends to models.</p></div>
        {status && (
          <div style={{ minWidth: 240 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}><span>AI requests this month</span><b>{status.used} / {status.limit.toLocaleString()}</b></div>
            <Meter value={status.used} max={status.limit} />
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Engine: {status.provider === 'local' ? 'on-server (no data leaves Aegis)' : `${status.provider}, with redaction ${status.redaction ? 'on' : 'OFF'}`}</div>
          </div>
        )}
      </div>
      {off && <div className="alert">AI is turned off for this workspace. An owner can turn it on in the Privacy Center.</div>}
      <div className="tabs">
        {[['copilot', 'Copilot'], ['notes', 'Notes to tasks'], ['email', 'Email writer'], ['privacy', 'Redaction preview']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'copilot' && <Copilot disabled={off || ro} />}
      {tab === 'notes' && (ro ? <p className="muted">Available to sales roles and above.</p> : <section className="panel panel-b" style={{ maxWidth: 820 }}><NotesSummarizer /></section>)}
      {tab === 'email' && (ro ? <p className="muted">Available to sales roles and above.</p> : <EmailWriter />)}
      {tab === 'privacy' && <RedactionPreview />}
    </div>
  );
}
