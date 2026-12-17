import { useEffect, useState } from 'react';
import { Routes, Route, NavLink, useNavigate, Link, useParams, useSearchParams } from 'react-router-dom';
import { Gauge, Building, ShieldAlert, ScrollText, Scale, Menu, Plus, LifeBuoy, ArrowLeft, Lock, Database, Sparkles, KeyRound } from 'lucide-react';
import { papi, session } from '../lib/api.js';
import { money, date, dateTime, ago, cap } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, Badge, Modal, Field, useToast, Meter, Empty } from '../components/ui.jsx';
import { LineChart, StackBar } from '../components/charts.jsx';
import { Logo } from '../App.jsx';

const PLAN_COLOR = { starter: '#8D8CC9', growth: '#3D3D99', enterprise: '#D9A21B' };

function ConsoleLogin() {
  const [f, setF] = useState({ email: '', password: '', totp: '' });
  const [mfa, setMfa] = useState(false);
  const [err, setErr] = useState('');
  const nav = useNavigate();
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    try { const r = await papi.post('/auth/login', f); if (r.mfaRequired) return setMfa(true); session.set('console', r.token); nav('/console'); } catch (ex) { setErr(ex.message); }
  };
  return (
    <div className="auth console-theme">
      <div className="auth-art">
        <Link to="/" className="brand" style={{ padding: 0 }}><Logo size={30} /> Aegis Provider Console</Link>
        <div><h1>Run the platform without seeing client data.</h1><p>Provision workspaces and manage plans, usage, billing status and security. Client CRM content stays encrypted and out of view unless the client approves access.</p></div>
        <p style={{ fontSize: 13 }}>Client user? <Link to="/login" style={{ color: '#F3D98B' }}>Sign in to your workspace</Link>.</p>
      </div>
      <div className="auth-form">
        <form onSubmit={submit}>
          <h2 style={{ fontSize: 22, marginBottom: 18 }}>Provider sign-in</h2>
          {err && <div className="alert" role="alert">{err}</div>}
          {!mfa ? <>
            <Field label="Email"><input className="input" type="email" autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          </> : <Field label="Authentication code"><input className="input" inputMode="numeric" maxLength={6} value={f.totp} onChange={(e) => setF({ ...f, totp: e.target.value })} autoFocus /></Field>}
          <button className="btn primary" style={{ width: '100%', justifyContent: 'center', height: 40 }}>{mfa ? 'Verify code' : 'Sign in'}</button>
          <div className="demo-box">Demo: <code>admin@aegis-crm.dev</code> · <code>Provider#2026</code>
            <div style={{ marginTop: 8 }}><button type="button" className="btn sm" onClick={() => setF({ email: 'admin@aegis-crm.dev', password: 'Provider#2026', totp: '' })}>Fill in demo details</button></div></div>
        </form>
      </div>
    </div>
  );
}

function Overview() {
  const { data: o, loading, error } = useLoad(() => papi.get('/overview'));
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  return (
    <>
      <div className="page-head"><div><h1>Platform overview</h1><p>Aggregate figures across all client workspaces. Counts only, never records.</p></div><Link className="btn primary" to="/console/tenants?new=1"><Plus size={16} /> Provision workspace</Link></div>
      <div className="ledger" style={{ marginBottom: 18 }}>
        <div><div className="k">Workspaces</div><div className="v">{o.capacity.used} <span style={{ fontSize: 15, color: 'var(--ink-3)' }}>/ {o.capacity.max}</span></div><Meter value={o.capacity.used} max={o.capacity.max} /></div>
        <div><div className="k">Monthly recurring revenue</div><div className="v">{money(o.mrr)}</div><div className="s">{money(o.arr)} annualised</div></div>
        <div><div className="k">Active seats</div><div className="v">{o.seats}</div><div className="s">across all clients</div></div>
        <div><div className="k">Records stored</div><div className="v">{o.records.toLocaleString()}</div><div className="s">encrypted per client</div></div>
        <div><div className="k">Support access</div><div className="v">{o.activeSupport}</div><div className="s">{o.pendingSupport} waiting for client approval</div></div>
      </div>
      <div className="cols">
        <div className="stack">
          <section className="panel"><div className="panel-h"><h2>Sign-ins and AI requests, last 14 days</h2><div className="legend"><span><i style={{ background: 'var(--accent)' }} />Sign-ins</span><span><i style={{ background: 'var(--ai)' }} />AI requests</span></div></div>
            <div className="panel-b"><LineChart data={o.days} series={[{ key: 'logins', color: 'var(--accent)', label: 'sign-ins' }, { key: 'ai', color: 'var(--ai)', label: 'AI requests' }]} /></div></section>
          <section className="panel"><div className="panel-h"><h2>Recent security alerts</h2><Link to="/console/security">Security</Link></div>
            <div className="scroll-x"><table className="table"><thead><tr><th>When</th><th>Event</th><th>Workspace</th><th>IP</th></tr></thead>
              <tbody>{o.alerts.map((a, i) => <tr key={i}><td className="muted">{dateTime(a.created_at)}</td><td><Badge kind={a.type === 'account_locked' ? 'risk' : 'pending'}>{cap(a.type)}</Badge></td><td>{a.tenant || (a.realm === 'provider' ? 'Provider console' : '—')}</td><td className="muted">{a.ip}</td></tr>)}</tbody></table></div></section>
        </div>
        <div className="stack">
          <section className="panel"><div className="panel-h"><h2>Plans</h2></div><div className="panel-b"><StackBar parts={Object.entries(o.byPlan).map(([k, v]) => ({ label: cap(k), value: v, color: PLAN_COLOR[k] }))} /></div></section>
          <section className="panel"><div className="panel-h"><h2>Status</h2></div><div className="panel-b"><StackBar parts={Object.entries(o.byStatus).map(([k, v]) => ({ label: cap(k), value: v, color: k === 'active' ? 'var(--ok)' : 'var(--risk)' }))} /></div></section>
          <div className="margin-note" style={{ borderColor: 'var(--accent)', background: 'var(--accent-2)' }}><h4 style={{ color: 'var(--accent)' }}><Lock size={14} /> Processor boundary</h4>This console reads account metadata and aggregate counts only. To see inside a workspace, request support access. The client decides, and sees everything you view. <Link to="/console/policy">Read the data access policy</Link></div>
        </div>
      </div>
    </>
  );
}

function Provision({ onClose, onDone }) {
  const { data: plans } = useLoad(() => papi.get('/plans'));
  const [f, setF] = useState({ name: '', slug: '', plan: 'starter', owner_name: '', owner_email: '', billing_email: '', industry: '', country: 'Pakistan', currency: 'PKR' });
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value, ...(k === 'name' && !s.slugTouched ? { slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) } : {}), ...(k === 'slug' ? { slugTouched: true } : {}) }));
  const save = async () => { try { setResult(await papi.post('/tenants', f)); onDone(); } catch (e) { setErr(e.message); } };
  if (result) return (
    <Modal title="Workspace ready" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <p>Send the owner these sign-in details through a secure channel. The temporary password is shown only once, and they must change it at first sign-in.</p>
      <dl className="kv"><dt>Workspace ID</dt><dd><code>{result.slug}</code></dd><dt>Owner email</dt><dd>{result.owner.email}</dd><dt>Temporary password</dt><dd><code style={{ fontSize: 15 }}>{result.owner.temporaryPassword}</code></dd><dt>Sign-in page</dt><dd>{window.location.origin}{result.loginUrl}</dd></dl>
    </Modal>
  );
  return (
    <Modal title="Provision a client workspace" onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Create workspace</button></>}>
      {err && <div className="alert">{err}</div>}
      <div className="grid2">
        <Field label="Client company name"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Workspace ID" hint="Used to sign in. Lowercase letters, numbers, dashes."><input className="input" value={f.slug} onChange={set('slug')} /></Field>
        <Field label="Owner's full name"><input className="input" value={f.owner_name} onChange={set('owner_name')} /></Field>
        <Field label="Owner's email"><input className="input" type="email" value={f.owner_email} onChange={set('owner_email')} /></Field>
        <Field label="Billing email" hint="Defaults to the owner's email"><input className="input" type="email" value={f.billing_email} onChange={set('billing_email')} /></Field>
        <Field label="Plan"><select className="input" value={f.plan} onChange={set('plan')}>{plans && Object.entries(plans).map(([k, p]) => <option key={k} value={k}>{p.label} — ${p.priceUsd}/mo, {p.seats} seats, {p.contacts.toLocaleString()} contacts</option>)}</select></Field>
        <Field label="Industry"><input className="input" value={f.industry} onChange={set('industry')} /></Field>
        <Field label="Country"><input className="input" value={f.country} onChange={set('country')} /></Field>
        <Field label="Currency"><select className="input" value={f.currency} onChange={set('currency')}>{['PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>A new 256-bit encryption key is generated for this workspace and stored wrapped by the platform master key.</p>
    </Modal>
  );
}

function Tenants() {
  const [params, setParams] = useSearchParams();
  const { data, loading, error, reload } = useLoad(() => papi.get('/tenants'));
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const rows = (data || []).filter((t) => !q || `${t.name} ${t.slug} ${t.industry} ${t.country}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="page-head"><div><h1>Client workspaces</h1><p>{data?.length ?? '…'} of 100 licensed workspaces in use.</p></div><button className="btn primary" onClick={() => setParams({ new: 1 })}><Plus size={16} /> Provision workspace</button></div>
      <input className="input" style={{ maxWidth: 340, marginBottom: 14 }} placeholder="Filter workspaces" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter workspaces" />
      <ErrorBox error={error} />
      <div className="panel scroll-x">
        {loading ? <Loading /> : !rows.length ? <Empty title="No workspaces">Provision your first client workspace.</Empty> : (
          <table className="table"><thead><tr><th>Workspace</th><th>Plan</th><th>Status</th><th className="num">Seats</th><th className="num">Records</th><th className="num">AI this month</th><th>Last active</th><th className="num">MRR</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id} className="click" tabIndex={0} onClick={() => nav(`/console/tenants/${t.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/console/tenants/${t.id}`)}>
                <td><b>{t.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{t.slug} · {t.country}</div></td>
                <td>{cap(t.plan)}</td><td><Badge kind={t.status}>{cap(t.status)}</Badge>{t.metrics.securityAlerts7d > 3 && <> <Badge kind="risk">{t.metrics.securityAlerts7d} alerts</Badge></>}</td>
                <td className="num">{t.metrics.seats}</td><td className="num">{t.metrics.records.toLocaleString()}</td><td className="num">{t.metrics.aiMonth}</td>
                <td className="muted">{ago(t.metrics.lastActive)}</td><td className="num">{money(t.mrr)}</td></tr>))}</tbody></table>
        )}
      </div>
      {params.get('new') && <Provision onClose={() => setParams({})} onDone={reload} />}
    </>
  );
}

function TenantDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { data: t, loading, error, reload } = useLoad(() => papi.get(`/tenants/${id}`), [id]);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  if (loading && !t) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const patch = async (body, msg) => { try { await papi.patch(`/tenants/${id}`, body); toast(msg); setModal(null); reload(); } catch (e) { toast(e.message, 'err'); } };
  const requestSupport = async () => { try { await papi.post(`/tenants/${id}/support-access`, form); toast('Request sent. The client owner must approve it.'); setModal(null); reload(); } catch (e) { toast(e.message, 'err'); } };
  const openSession = async (gid) => { try { const r = await papi.post(`/support-access/${gid}/session`); window.open(`/app#support=${r.token}`, '_blank', 'noopener'); } catch (e) { toast(e.message, 'err'); } };
  const remove = async () => { try { await papi.del(`/tenants/${id}`, { confirm: form.confirm }); toast('Workspace deleted and its key destroyed'); nav('/console/tenants'); } catch (e) { toast(e.message, 'err'); } };
  const m = t.metrics, L = t.limits;
  const live = t.support.find((s) => s.status === 'approved' && new Date(s.expires_at) > new Date());

  return (
    <>
      <Link to="/console/tenants" className="btn ghost sm" style={{ paddingLeft: 0, marginBottom: 10 }}><ArrowLeft size={15} /> Workspaces</Link>
      <div className="page-head">
        <div><h1>{t.name}</h1><p><Badge kind={t.status}>{cap(t.status)}</Badge> {cap(t.plan)} plan · {t.industry} · {t.country} · client since {date(t.created_at)}{t.suspended_reason && <> · <span style={{ color: 'var(--risk)' }}>{t.suspended_reason}</span></>}</p></div>
        <div className="btn-row">
          {live ? <button className="btn primary" onClick={() => openSession(live.id)}><LifeBuoy size={15} /> Open support session</button>
            : <button className="btn" onClick={() => { setForm({ reason: '', duration_min: 60 }); setModal('support'); }}><LifeBuoy size={15} /> Request support access</button>}
          <button className="btn" onClick={() => { setForm({ plan: t.plan, billing_email: t.billing_email }); setModal('plan'); }}>Change plan</button>
          {t.status === 'active' ? <button className="btn danger" onClick={() => { setForm({ reason: '' }); setModal('suspend'); }}>Suspend</button>
            : <button className="btn" onClick={() => patch({ status: 'active' }, 'Workspace reactivated')}>Reactivate</button>}
        </div>
      </div>

      <div className="ledger" style={{ marginBottom: 18 }}>
        <div><div className="k">Seats</div><div className="v">{m.seats} / {L.seats}</div><Meter value={m.seats} max={L.seats} /></div>
        <div><div className="k">Contacts</div><div className="v">{m.contacts.toLocaleString()}</div><Meter value={m.contacts} max={L.contacts} /></div>
        <div><div className="k">AI requests this month</div><div className="v">{m.aiMonth}</div><Meter value={m.aiMonth} max={L.aiCredits} /></div>
        <div><div className="k">Storage estimate</div><div className="v">{m.storageKb.toLocaleString()} KB</div><div className="s">{m.records.toLocaleString()} records</div></div>
        <div><div className="k">MRR</div><div className="v">{money(t.mrr)}</div><div className="s">DPA {t.dpa_accepted ? 'accepted' : 'not accepted'}</div></div>
      </div>

      <div className="cols">
        <div className="stack">
          <section className="panel"><div className="panel-h"><h2>Support access history</h2></div>
            <div className="rows">{t.support.length ? t.support.map((s) => <div className="row" key={s.id} style={{ alignItems: 'flex-start' }}><Badge kind={s.status}>{cap(s.status)}</Badge><div className="grow"><div>{s.reason}</div><div className="muted" style={{ fontSize: 12.5 }}>{s.requested_by_label} · {s.duration_min} min · {dateTime(s.created_at)}{s.expires_at && ` · expires ${dateTime(s.expires_at)}`}</div></div></div>) : <div className="panel-b muted">No support requests.</div>}</div></section>
          <section className="panel"><div className="panel-h"><h2>Provider actions on this workspace</h2><span className="muted">Also visible to the client</span></div>
            <div className="scroll-x"><table className="table"><tbody>{t.providerActions.map((a, i) => <tr key={i}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{dateTime(a.created_at)}</td><td>{a.actor_label}</td><td><code style={{ fontSize: 12.5 }}>{a.action}</code></td></tr>)}</tbody></table>{!t.providerActions.length && <div className="panel-b muted">None yet.</div>}</div></section>
          <section className="panel"><div className="panel-h"><h2>Security events</h2></div>
            <div className="scroll-x" style={{ maxHeight: 300, overflowY: 'auto' }}><table className="table"><tbody>{t.security.map((s, i) => <tr key={i}><td className="muted">{dateTime(s.created_at)}</td><td><Badge kind={s.type === 'login_success' ? 'ok' : s.type === 'account_locked' ? 'risk' : 'pending'}>{cap(s.type)}</Badge></td><td className="muted">{s.ip}</td></tr>)}</tbody></table></div></section>
        </div>
        <div className="stack">
          <section className="panel"><div className="panel-h"><h2>Account contacts</h2></div>
            <div className="rows">{t.users.map((u) => <div className="row" key={u.id}><div className="grow">{u.name ? <><b>{u.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{u.email}</div></> : <span className="muted">{cap(u.role)} user (details hidden)</span>}</div><Badge>{u.role}</Badge>{u.mfa && <Badge kind="ok">MFA</Badge>}</div>)}</div>
            <div className="panel-b muted" style={{ fontSize: 12.5 }}>Names and emails are shown only for owners and admins, the people you need for account management.</div></section>
          <section className="panel"><div className="panel-h"><h2>Billing</h2></div><dl className="kv panel-b"><dt>Billing email</dt><dd>{t.billing_email}</dd><dt>Currency</dt><dd>{t.currency}</dd><dt>AI setting</dt><dd>{t.ai_enabled ? (t.ai_mode === 'local' ? 'On server only' : 'Auto') : 'Off'}</dd></dl></section>
          <section className="panel"><div className="panel-h"><h2>Offboarding</h2></div><div className="panel-b"><p className="muted" style={{ fontSize: 13 }}>Ask the client to export their data first. Deleting a workspace erases its records and destroys its encryption key.</p><button className="btn danger" onClick={() => { setForm({ confirm: '' }); setModal('delete'); }}>Delete workspace</button></div></section>
        </div>
      </div>

      {modal === 'support' && (
        <Modal title="Request support access" onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn primary" onClick={requestSupport}>Send request to client</button></>}>
          <p className="muted">The workspace owner sees your reason and decides. If they approve, you get read-only access with personal data masked, and each page you open is logged in their audit log.</p>
          <Field label="Reason" hint="Be specific, e.g. a ticket number and what you need to check."><textarea className="input" rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <Field label="Duration"><select className="input" value={form.duration_min} onChange={(e) => setForm({ ...form, duration_min: Number(e.target.value) })}><option value={30}>30 minutes</option><option value={60}>1 hour</option><option value={120}>2 hours</option></select></Field>
        </Modal>
      )}
      {modal === 'plan' && (
        <Modal title="Change plan" onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn primary" onClick={() => patch(form, 'Plan updated')}>Save</button></>}>
          <Field label="Plan"><select className="input" value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>{['starter', 'growth', 'enterprise'].map((p) => <option key={p} value={p}>{cap(p)}</option>)}</select></Field>
          <Field label="Billing email"><input className="input" value={form.billing_email || ''} onChange={(e) => setForm({ ...form, billing_email: e.target.value })} /></Field>
        </Modal>
      )}
      {modal === 'suspend' && (
        <Modal title={`Suspend ${t.name}?`} onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn danger solid" onClick={() => patch({ status: 'suspended', reason: form.reason }, 'Workspace suspended')}>Suspend workspace</button></>}>
          <p>Users are signed out and can't sign in until you reactivate. Their data is kept.</p>
          <Field label="Reason (shown in the audit log)"><input className="input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Invoice overdue 60 days" /></Field>
        </Modal>
      )}
      {modal === 'delete' && (
        <Modal title={`Permanently delete ${t.name}?`} onClose={() => setModal(null)} footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn danger solid" disabled={form.confirm !== t.slug} onClick={remove}>Delete permanently</button></>}>
          <p>All contacts, deals, notes, tasks and users are erased, and the workspace encryption key is destroyed, so backups can't be decrypted either. This cannot be undone.</p>
          <Field label={`Type ${t.slug} to confirm`}><input className="input" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} /></Field>
        </Modal>
      )}
    </>
  );
}

function Security() {
  const { data, loading } = useLoad(() => papi.get('/security'));
  if (loading) return <Loading />;
  return (
    <>
      <div className="page-head"><div><h1>Security</h1><p>Authentication telemetry for the last 7 days. Event types and IP addresses only, with no content.</p></div></div>
      <div className="cols-even">
        <section className="panel"><div className="panel-h"><h2>Events by type</h2></div><table className="table"><tbody>{data.byType.map((x, i) => <tr key={i}><td><Badge kind={x.type === 'login_success' ? 'ok' : 'pending'}>{cap(x.type)}</Badge></td><td className="muted">{x.realm}</td><td className="num"><b>{x.n}</b></td></tr>)}</tbody></table></section>
        <section className="panel"><div className="panel-h"><h2>Workspaces with most failures</h2></div><table className="table"><tbody>{data.byTenant.map((x) => <tr key={x.tenant_id}><td><Link to={`/console/tenants/${x.tenant_id}`}>{x.tenant}</Link></td><td className="num"><b>{x.n}</b></td></tr>)}</tbody></table></section>
        <section className="panel"><div className="panel-h"><h2>Two-step verification coverage</h2></div><div className="panel-b stack" style={{ gap: 12 }}>{data.mfaCoverage.map((x) => <div key={x.tenant}><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>{x.tenant}</span><b>{x.mfa}/{x.total}</b></div><Meter value={x.mfa} max={x.total} /></div>)}</div></section>
      </div>
    </>
  );
}

function Audit() {
  const { data, loading } = useLoad(() => papi.get('/audit'));
  return (
    <>
      <div className="page-head"><div><h1>Provider audit trail</h1><p>Every action by provider staff. Entries about a workspace also appear in that client's own audit log.</p></div></div>
      <div className="panel scroll-x">{loading ? <Loading /> : (
        <table className="table"><thead><tr><th>When</th><th>Staff</th><th>Action</th><th>Workspace</th><th>Details</th></tr></thead>
          <tbody>{data.map((a, i) => <tr key={i}><td className="muted" style={{ whiteSpace: 'nowrap' }}>{dateTime(a.created_at)}</td><td>{a.actor_label}</td><td><code style={{ fontSize: 12.5 }}>{a.action}</code></td><td>{a.tenant || '—'}</td><td className="muted" style={{ fontSize: 12.5 }}>{a.meta ? Object.entries(a.meta).map(([k, v]) => `${k}: ${v}`).join(' · ') : ''}</td></tr>)}</tbody></table>)}</div>
    </>
  );
}

function Policy() {
  const { data, loading } = useLoad(() => papi.get('/data-policy'));
  if (loading) return <Loading />;
  return (
    <>
      <div className="page-head"><div><h1>Data access policy</h1><p>{data.role}. This is enforced in code: the console's API has no route that returns client CRM records.</p></div></div>
      <div className="policy-grid">
        <section className="panel panel-b policy-col"><h3 style={{ color: 'var(--ok)' }}>What we can see</h3>{data.visible.map((v) => <div className="policy-item" key={v.item}><b>{v.item}</b><span>{v.detail}</span><div className="muted" style={{ fontSize: 12 }}>Basis: {v.basis}</div></div>)}</section>
        <section className="panel panel-b policy-col"><h3 style={{ color: 'var(--risk)' }}>What we never see</h3>{data.hidden.map((v) => <div className="policy-item" key={v.item}><b>{v.item}</b><span>{v.detail}</span></div>)}</section>
        <section className="panel panel-b policy-col"><h3 style={{ color: 'var(--warn)' }}>Only by exception</h3>{data.exceptional.map((v) => <div className="policy-item" key={v.item}><b>{v.item}</b><span>{v.detail}</span></div>)}</section>
      </div>
      <p className="muted" style={{ fontSize: 12.5, marginTop: 16 }}>Based on GDPR Article 28 processor duties, the strictest common baseline. Pakistan's Personal Data Protection Bill had not been enacted at the time of writing, so review this policy with a lawyer before signing client contracts.</p>
    </>
  );
}

function Platform() {
  const { data: p, loading, error } = useLoad(() => papi.get('/platform'));
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  const ok = (b, yes = 'Set', no = 'Not set') => <Badge kind={b ? 'ok' : 'pending'}>{b ? yes : no}</Badge>;
  return (
    <>
      <div className="page-head"><div><h1>Platform</h1><p>What this deployment is connected to. Connections are set with environment variables on your host, so secrets never pass through the browser or the database.</p></div></div>
      <div className="cols-even">
        <section className="panel"><div className="panel-h"><h2><Database size={16} style={{ verticalAlign: -2 }} /> Database</h2>{ok(p.database.kind === 'postgres', 'PostgreSQL', 'SQLite')}</div>
          <dl className="kv panel-b"><dt>Connected to</dt><dd>{p.database.label}</dd>{p.database.kind === 'postgres' && <><dt>TLS</dt><dd>{p.database.ssl}</dd><dt>Schema</dt><dd><code>{p.database.schema}</code></dd></>}</dl>
          <div className="panel-b" style={{ paddingTop: 0 }}>
            {p.database.kind === 'sqlite'
              ? <div className="alert info" style={{ margin: 0 }}>Running on a local SQLite file. To use Supabase or any PostgreSQL, set <code>DATABASE_URL</code> to its connection string and restart. Tables are created automatically.</div>
              : <p className="muted" style={{ fontSize: 13, margin: 0 }}>Tables live in a private schema with row-level security on, and Supabase's public <code>anon</code>/<code>authenticated</code> roles have no access.</p>}
          </div></section>
        <section className="panel"><div className="panel-h"><h2><Sparkles size={16} style={{ verticalAlign: -2 }} /> AI model</h2>{ok(p.ai.provider !== 'local', cap(p.ai.provider), 'On-server only')}</div>
          <dl className="kv panel-b"><dt>Provider</dt><dd>{p.ai.provider === 'local' ? 'Built-in engine (no external calls)' : p.ai.provider}</dd><dt>Model</dt><dd>{p.ai.model || 'Default'}</dd><dt>Anthropic key</dt><dd>{ok(p.ai.anthropicKey)}</dd><dt>OpenAI-compatible key</dt><dd>{ok(p.ai.openaiKey)}{p.ai.openaiBaseUrl && <span className="muted"> · {p.ai.openaiBaseUrl}</span>}</dd></dl>
          <div className="panel-b" style={{ paddingTop: 0 }}><p className="muted" style={{ fontSize: 13, margin: 0 }}>Set <code>ANTHROPIC_API_KEY</code>, or <code>OPENAI_API_KEY</code> with an optional <code>OPENAI_BASE_URL</code> (works with Groq, Together, OpenRouter, Ollama). Each client still chooses in their Privacy Center whether their data may use it, and personal data is redacted first.</p></div></section>
        <section className="panel"><div className="panel-h"><h2><KeyRound size={16} style={{ verticalAlign: -2 }} /> Secrets</h2></div>
          <dl className="kv panel-b"><dt>Master key</dt><dd>{ok(p.security.masterKeyFromEnv, 'From environment', 'Auto-generated (dev only)')}</dd><dt>Session secret</dt><dd>{ok(p.security.jwtFromEnv, 'From environment', 'Auto-generated (dev only)')}</dd><dt>Mode</dt><dd>{p.security.production ? 'Production' : 'Development'}</dd></dl>
          <div className="panel-b" style={{ paddingTop: 0 }}><p className="muted" style={{ fontSize: 13, margin: 0 }}>Back up <code>MASTER_KEY</code> somewhere safe. Without it, encrypted contact data can't be read, even with a database backup.</p></div></section>
        <section className="panel"><div className="panel-h"><h2>Limits</h2></div>
          <dl className="kv panel-b"><dt>Workspaces</dt><dd>Up to {p.limits.maxTenants} (<code>MAX_TENANTS</code>)</dd><dt>Support access</dt><dd>Up to {p.limits.supportAccessMaxMin} minutes per grant</dd></dl></section>
      </div>
    </>
  );
}

function ConsoleShell() {
  const nav = useNavigate();
  const [me, setMe] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!session.get('console')) { nav('/console/login', { replace: true }); return; }
    papi.get('/me').then(setMe).catch(() => nav('/console/login', { replace: true }));
    const out = (e) => e.detail === 'console' && nav('/console/login', { replace: true });
    window.addEventListener('aegis:signed-out', out);
    return () => window.removeEventListener('aegis:signed-out', out);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me) return <Loading label="Opening the console" />;
  return (
    <div className="shell console-theme" onClick={() => open && setOpen(false)}>
      <aside className={`side ${open ? 'open' : ''}`}>
        <div className="brand"><Logo /><div>Aegis Console<small>Provider operations</small></div></div>
        <nav className="nav" aria-label="Console">
          <NavLink to="/console" end><Gauge size={17} /> Overview</NavLink>
          <NavLink to="/console/tenants"><Building size={17} /> Workspaces</NavLink>
          <NavLink to="/console/security"><ShieldAlert size={17} /> Security</NavLink>
          <NavLink to="/console/audit"><ScrollText size={17} /> Audit trail</NavLink>
          <NavLink to="/console/policy"><Scale size={17} /> Data access policy</NavLink>
          <NavLink to="/console/platform"><Database size={17} /> Platform</NavLink>
        </nav>
        <div className="side-foot"><div className="who">{me.name}</div><div>{me.email}</div><button style={{ marginTop: 6 }} onClick={() => { session.set('console', null); nav('/console/login'); }}>Sign out</button></div>
      </aside>
      <div className="main">
        <div className="topbar mobile-only"><button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setOpen(!open); }} aria-label="Open menu"><Menu size={18} /></button><span className="ws">Provider console</span></div>
        <div className="content">
          <Routes>
            <Route index element={<Overview />} />
            <Route path="tenants" element={<Tenants />} />
            <Route path="tenants/:id" element={<TenantDetail />} />
            <Route path="security" element={<Security />} />
            <Route path="audit" element={<Audit />} />
            <Route path="policy" element={<Policy />} />
            <Route path="platform" element={<Platform />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}

export default function ConsoleApp() {
  return (
    <Routes>
      <Route path="login" element={<ConsoleLogin />} />
      <Route path="*" element={<ConsoleShell />} />
    </Routes>
  );
}
