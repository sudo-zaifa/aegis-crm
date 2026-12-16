import { useState } from 'react';
import { ShieldCheck, KeyRound, Download, Clock, Check, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { dateTime, cap, ago } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Badge, useToast, Field, Modal, Empty } from '../components/ui.jsx';
import { useMe } from '../App.jsx';

function SupportAccess({ isOwner }) {
  const { data, loading, reload } = useLoad(() => api.get('/workspace/support-access'));
  const toast = useToast();
  const decide = async (id, d) => { try { await api.post(`/workspace/support-access/${id}/${d}`); toast(d === 'approve' ? 'Access approved for the requested time' : d === 'deny' ? 'Request denied' : 'Access revoked'); reload(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <section className="panel">
      <div className="panel-h"><h2>Provider support access</h2></div>
      <div className="panel-b" style={{ paddingBottom: 6 }}><p className="muted" style={{ fontSize: 13 }}>Aegis staff can't open your workspace unless an owner approves a specific request. Approved access is read-only, personal data stays masked, it expires automatically, and every page viewed appears in your audit log.</p></div>
      {loading ? <Loading /> : !data.length ? <div className="panel-b muted">No requests yet.</div> : (
        <div className="rows">
          {data.map((g) => (
            <div className="row" key={g.id} style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div><Badge kind={g.status}>{cap(g.status)}</Badge> <b>{g.requested_by_label}</b> <span className="muted">asked for {g.duration_min} min · {ago(g.created_at)}</span></div>
                <div style={{ marginTop: 4 }}>{g.reason}</div>
                {g.status === 'approved' && <div className="muted" style={{ fontSize: 12.5 }}>Expires {dateTime(g.expires_at)}</div>}
              </div>
              {isOwner && g.status === 'pending' && <div className="btn-row"><button className="btn sm primary" onClick={() => decide(g.id, 'approve')}><Check size={14} /> Approve</button><button className="btn sm" onClick={() => decide(g.id, 'deny')}><X size={14} /> Deny</button></div>}
              {isOwner && g.status === 'approved' && <button className="btn sm danger" onClick={() => decide(g.id, 'revoke')}>Revoke now</button>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function AuditLog() {
  const [actor, setActor] = useState('');
  const { data, loading, error } = useLoad(() => api.get(`/workspace/audit${actor ? `?actor_type=${actor}` : ''}`), [actor]);
  return (
    <section className="panel">
      <div className="panel-h"><h2>Audit log</h2>
        <select className="input" style={{ width: 210 }} value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Filter by actor">
          <option value="">Everyone</option><option value="user">Your team</option><option value="provider">Provider staff</option><option value="provider_support">Provider support sessions</option><option value="system">System</option>
        </select>
      </div>
      <ErrorBox error={error} />
      <div className="scroll-x" style={{ maxHeight: 460, overflowY: 'auto' }}>
        {loading ? <Loading /> : !data.length ? <Empty title="No entries">Nothing matches this filter.</Empty> : (
          <table className="table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
            <tbody>{data.map((a) => (
              <tr key={a.id}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{dateTime(a.created_at)}</td>
                <td>{a.actor_type.startsWith('provider') ? <Badge kind="pending">{a.actor_type === 'provider' ? 'Provider' : 'Support'}</Badge> : null} {a.actor_label || a.actor_type}</td>
                <td><code style={{ fontSize: 12.5 }}>{a.action}</code></td>
                <td className="muted" style={{ fontSize: 12.5 }}>{a.meta ? Object.entries(a.meta).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ') : a.entity || ''}</td></tr>))}</tbody></table>
        )}
      </div>
    </section>
  );
}

export default function Privacy() {
  const me = useMe();
  const toast = useToast();
  const isOwner = me.user.role === 'owner' && !me.readOnly;
  const isAdmin = ['owner', 'admin'].includes(me.user.role);
  const { data: p, loading, error, reload } = useLoad(() => api.get('/workspace/privacy'));
  const { data: requests } = useLoad(() => (isAdmin ? api.get('/workspace/privacy-requests') : Promise.resolve([])));
  const [confirmRedaction, setConfirmRedaction] = useState(false);
  if (loading && !p) return <div className="content"><Loading /></div>;
  if (error) return <div className="content"><ErrorBox error={error} /></div>;

  const save = async (patch, msg = 'Privacy settings saved') => { try { await api.patch('/workspace/privacy', patch); toast(msg); reload(); me.refresh(); } catch (e) { toast(e.message, 'err'); } };
  const exportAll = async () => {
    try {
      const data = await api.get('/workspace/export');
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `${me.tenant.slug}-export.json` });
      a.click(); URL.revokeObjectURL(a.href); toast('Workspace export downloaded');
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <div className="content">
      <div className="page-head"><div><h1>Privacy Center</h1><p>Your company is the data controller, and Aegis processes data only on your instructions. Control how AI uses your data, how long records are kept, and who has accessed them.</p></div></div>

      <div className="cols">
        <div className="stack">
          <section className="panel">
            <div className="panel-h"><h2>AI and your data</h2>{!isOwner && <span className="muted">Only owners can change these</span>}</div>
            <div className="panel-b">
              <label className="check" style={{ marginBottom: 14 }}><input type="checkbox" checked={p.ai_enabled} disabled={!isOwner} onChange={(e) => save({ ai_enabled: e.target.checked })} />
                <span><b>Turn on AI features</b><br /><span className="muted" style={{ fontSize: 13 }}>Copilot, summaries, email drafts, smart search. Scoring and risk always run on the server.</span></span></label>
              <Field label="Where AI runs">
                <select className="input" value={p.ai_mode} disabled={!isOwner || !p.ai_enabled} onChange={(e) => save({ ai_mode: e.target.value })}>
                  <option value="auto">Use the external model when configured, with redaction{p.external_model ? ` (${p.external_model})` : ''}</option>
                  <option value="local">On the Aegis server only — nothing leaves the platform</option>
                </select>
                <span className="hint">{p.external_model ? `An external model (${p.external_model}) is configured for this platform.` : 'No external model is configured, so AI already runs entirely on the server.'}</span>
              </Field>
              <label className="check"><input type="checkbox" checked={p.ai_redaction} disabled={!isOwner} onChange={(e) => (e.target.checked ? save({ ai_redaction: true }) : setConfirmRedaction(true))} />
                <span><b>Redact personal data before it reaches a model</b><br /><span className="muted" style={{ fontSize: 13 }}>Strongly recommended. See it in action under AI Studio → Redaction preview.</span></span></label>
            </div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2><Clock size={16} style={{ verticalAlign: -2 }} /> Data retention</h2></div>
            <div className="panel-b">
              <Field label="Delete activity notes older than" hint="Runs hourly. Contacts and deals are kept; only the interaction history is purged.">
                <select className="input" style={{ maxWidth: 300 }} value={p.retention_days} disabled={!isOwner} onChange={(e) => save({ retention_days: Number(e.target.value) })}>
                  <option value={0}>Keep indefinitely</option><option value={365}>1 year</option><option value={730}>2 years</option><option value={1095}>3 years</option><option value={1825}>5 years</option>
                </select>
              </Field>
            </div>
          </section>

          <SupportAccess isOwner={isOwner} />
          {isAdmin && <AuditLog />}
        </div>

        <div className="stack">
          <section className="panel">
            <div className="panel-h"><h2><KeyRound size={16} style={{ verticalAlign: -2 }} /> Encryption</h2><ShieldCheck size={18} color="var(--ok)" /></div>
            <dl className="kv panel-b">
              <dt>Algorithm</dt><dd>{p.encryption.algorithm}</dd><dt>Encrypted fields</dt><dd>{p.encryption.scope}</dd><dt>Keys</dt><dd>{p.encryption.keyModel}</dd>
              <dt>On deletion</dt><dd>Your workspace key is destroyed, so any copies in backups can no longer be read</dd>
            </dl>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Data processing agreement</h2></div>
            <div className="panel-b">
              {p.dpa_accepted_at ? <p><Badge kind="ok">Accepted</Badge> on {dateTime(p.dpa_accepted_at)}</p> : <p className="muted">Not yet accepted.</p>}
              <p className="muted" style={{ fontSize: 13 }}>Covers processing only on your instructions, staff confidentiality, security measures, sub-processors, breach notification, and deletion or return of data at the end of the contract.</p>
              {isOwner && !p.dpa_accepted_at && <button className="btn primary sm" onClick={() => save({ accept_dpa: true }, 'DPA accepted')}>Accept the DPA</button>}
            </div>
          </section>

          {isOwner && (
            <section className="panel"><div className="panel-h"><h2>Take your data with you</h2></div>
              <div className="panel-b"><p className="muted" style={{ fontSize: 13 }}>Download every contact, company, deal, note and task as decrypted JSON. The export is recorded in the audit log.</p><button className="btn" onClick={exportAll}><Download size={15} /> Export the whole workspace</button></div></section>
          )}

          {isAdmin && (
            <section className="panel"><div className="panel-h"><h2>Data subject requests</h2></div>
              <div className="panel-b" style={{ paddingBottom: 6 }}><p className="muted" style={{ fontSize: 13 }}>Handle access and erasure requests from a contact's page. Completed requests are listed here as evidence.</p></div>
              <div className="rows">{requests?.length ? requests.map((r) => <div className="row" key={r.id}><Badge kind={r.type === 'erase' ? 'risk' : 'lead'}>{r.type === 'erase' ? 'Erasure' : 'Access'}</Badge><span className="grow">{r.subject_label}</span><span className="muted" style={{ fontSize: 12.5 }}>{dateTime(r.completed_at)}</span></div>) : <div className="panel-b muted">No requests handled yet.</div>}</div></section>
          )}

          <section className="panel"><div className="panel-h"><h2>AI use, last 30 days</h2></div>
            <div className="rows">{p.ai_last_30d.length ? p.ai_last_30d.map((x, i) => <div className="row" key={i}><span className="grow">{cap(x.feature)}</span><Badge kind={x.provider === 'local' ? 'ok' : 'ai'}>{x.provider === 'local' ? 'on server' : x.provider}</Badge><b>{x.n}</b></div>) : <div className="panel-b muted">No AI use yet.</div>}</div></section>
        </div>
      </div>

      {confirmRedaction && (
        <Modal title="Turn off redaction?" onClose={() => setConfirmRedaction(false)} footer={<><button className="btn" onClick={() => setConfirmRedaction(false)}>Keep redaction on</button><button className="btn danger solid" onClick={() => { setConfirmRedaction(false); save({ ai_redaction: false }); }}>Turn off redaction</button></>}>
          <p>Contact names, emails, phone numbers and notes would be sent to the external model as written. Do this only if your agreement with the model provider covers personal data, and your contacts have been told.</p>
        </Modal>
      )}
    </div>
  );
}
