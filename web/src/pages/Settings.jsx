import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserPlus, KeyRound, ShieldCheck } from 'lucide-react';
import { api, session } from '../lib/api.js';
import { ago, cap } from '../lib/format.js';
import { useLoad, Loading, Badge, useToast, Field, Modal, Meter } from '../components/ui.jsx';
import { useMe } from '../App.jsx';

const ROLE_HELP = { owner: 'Everything, including privacy settings and support approvals', admin: 'Manage team, settings, audit log and data requests', manager: 'Sell, plus delete records and recalculate insights', sales: 'Create and edit contacts, deals and tasks', viewer: 'Read-only' };

function Team() {
  const me = useMe();
  const toast = useToast();
  const { data, loading, reload } = useLoad(() => api.get('/workspace/team'));
  const [invite, setInvite] = useState(null);
  const [secret, setSecret] = useState(null);
  const isOwner = me.user.role === 'owner';
  const send = async () => { try { const r = await api.post('/workspace/team', invite); setInvite(null); setSecret({ title: `${r.name} added`, email: r.email, pw: r.temporaryPassword }); reload(); } catch (e) { toast(e.message, 'err'); } };
  const update = async (u, patch) => { try { await api.patch(`/workspace/team/${u.id}`, patch); toast('Team member updated'); reload(); } catch (e) { toast(e.message, 'err'); } };
  const reset = async (u) => { try { const r = await api.post(`/workspace/team/${u.id}/reset-password`); setSecret({ title: `Password reset for ${u.name}`, email: u.email, pw: r.temporaryPassword }); } catch (e) { toast(e.message, 'err'); } };
  return (
    <section className="panel">
      <div className="panel-h"><h2>Team</h2><button className="btn primary sm" onClick={() => setInvite({ name: '', email: '', role: 'sales' })}><UserPlus size={15} /> Add member</button></div>
      <div className="scroll-x">{loading ? <Loading /> : (
        <table className="table"><thead><tr><th>Member</th><th>Role</th><th>MFA</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>{data.map((u) => (
            <tr key={u.id} style={{ opacity: u.status === 'disabled' ? 0.55 : 1 }}>
              <td><b>{u.name}</b><div className="muted" style={{ fontSize: 12.5 }}>{u.email}</div></td>
              <td><select className="input" style={{ width: 130 }} value={u.role} disabled={u.id === me.user.id || (u.role === 'owner' && !isOwner)} onChange={(e) => update(u, { role: e.target.value })} aria-label={`Role for ${u.name}`}>
                {['owner', 'admin', 'manager', 'sales', 'viewer'].filter((r) => isOwner || r !== 'owner' || u.role === 'owner').map((r) => <option key={r} value={r}>{cap(r)}</option>)}</select></td>
              <td>{u.mfa ? <Badge kind="ok">On</Badge> : <Badge>Off</Badge>}</td>
              <td className="muted">{ago(u.last_login)}</td>
              <td className="btn-row" style={{ justifyContent: 'flex-end' }}>{u.id !== me.user.id && <>
                <button className="btn sm" onClick={() => reset(u)}>Reset password</button>
                <button className="btn sm" onClick={() => update(u, { status: u.status === 'active' ? 'disabled' : 'active' })}>{u.status === 'active' ? 'Disable' : 'Enable'}</button></>}</td>
            </tr>))}</tbody></table>
      )}</div>
      <div className="panel-b muted" style={{ fontSize: 12.5 }}>{Object.entries(ROLE_HELP).map(([r, h]) => <div key={r}><b style={{ color: 'var(--ink-2)' }}>{cap(r)}:</b> {h}</div>)}</div>
      {invite && (
        <Modal title="Add a team member" onClose={() => setInvite(null)} footer={<><button className="btn" onClick={() => setInvite(null)}>Cancel</button><button className="btn primary" onClick={send}>Add member</button></>}>
          <Field label="Full name"><input className="input" value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} autoFocus /></Field>
          <Field label="Work email"><input className="input" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
          <Field label="Role" hint={ROLE_HELP[invite.role]}><select className="input" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>{['admin', 'manager', 'sales', 'viewer', ...(isOwner ? ['owner'] : [])].map((r) => <option key={r} value={r}>{cap(r)}</option>)}</select></Field>
        </Modal>
      )}
      {secret && (
        <Modal title={secret.title} onClose={() => setSecret(null)} footer={<button className="btn primary" onClick={() => setSecret(null)}>Done</button>}>
          <p>Share these details through a secure channel. The temporary password is shown only once, and they'll be asked to change it at first sign-in.</p>
          <dl className="kv"><dt>Workspace</dt><dd><code>{me.tenant.slug}</code></dd><dt>Email</dt><dd>{secret.email}</dd><dt>Temporary password</dt><dd><code style={{ fontSize: 15 }}>{secret.pw}</code></dd></dl>
        </Modal>
      )}
    </section>
  );
}

function Workspace() {
  const me = useMe();
  const toast = useToast();
  const [f, setF] = useState({ name: me.tenant.name, currency: me.tenant.currency, industry: me.tenant.industry || '' });
  const { data: u } = useLoad(() => api.get('/workspace/usage'));
  const save = async () => { try { await api.patch('/workspace/settings', f); toast('Workspace settings saved'); me.refresh(); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="cols-even">
      <section className="panel"><div className="panel-h"><h2>Workspace</h2></div><div className="panel-b">
        <Field label="Company name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid2">
          <Field label="Currency"><select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{['USD', 'PKR', 'EUR', 'GBP', 'AED', 'SAR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Industry"><input className="input" value={f.industry} onChange={(e) => setF({ ...f, industry: e.target.value })} /></Field>
        </div>
        <button className="btn primary" onClick={save}>Save workspace</button></div></section>
      {u && <section className="panel"><div className="panel-h"><h2>{u.label} plan</h2><span className="muted">${u.priceUsd}/month</span></div><div className="panel-b stack" style={{ gap: 14 }}>
        {[['Seats', u.seatsUsed, u.seats], ['Contacts', u.contactsUsed, u.contacts], ['AI requests this month', u.aiUsed, u.aiCredits]].map(([l, v, m]) => (
          <div key={l}><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span>{l}</span><b>{v.toLocaleString()} / {m.toLocaleString()}</b></div><Meter value={v} max={m} /></div>))}
        <p className="muted" style={{ fontSize: 12.5, margin: 0 }}>To change plan, contact your Aegis provider.</p></div></section>}
    </div>
  );
}

function Account() {
  const me = useMe();
  const toast = useToast();
  const [params] = useSearchParams();
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [mfa, setMfa] = useState(null);
  const [code, setCode] = useState('');
  const change = async (e) => {
    e.preventDefault();
    if (pw.next !== pw.confirm) return toast('New passwords do not match', 'err');
    try { const r = await api.post('/auth/change-password', pw); session.set('app', r.token); setPw({ current: '', next: '', confirm: '' }); toast('Password changed — other sessions were signed out'); me.refresh(); } catch (ex) { toast(ex.message, 'err'); }
  };
  const startMfa = async () => { try { setMfa(await api.post('/auth/mfa/setup')); } catch (e) { toast(e.message, 'err'); } };
  const enableMfa = async () => { try { await api.post('/auth/mfa/enable', { code }); setMfa(null); setCode(''); toast('Two-step verification is on'); me.refresh(); } catch (e) { toast(e.message, 'err'); } };
  const disableMfa = async () => { const p = window.prompt('Enter your password to turn off two-step verification'); if (!p) return; try { await api.post('/auth/mfa/disable', { password: p }); toast('Two-step verification is off'); me.refresh(); } catch (e) { toast(e.message, 'err'); } };
  const everywhere = async () => { try { await api.post('/auth/logout-everywhere'); session.set('app', null); window.location.href = '/login'; } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="cols-even">
      <section className="panel"><div className="panel-h"><h2><KeyRound size={16} style={{ verticalAlign: -2 }} /> Password</h2></div>
        <form className="panel-b" onSubmit={change}>
          {(params.get('changePassword') || me.user.mustChangePassword) && <div className="alert info">Please replace your temporary password before you continue.</div>}
          <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password" hint="At least 10 characters with upper and lower case letters and a number."><input className="input" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <Field label="Confirm new password"><input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
          <button className="btn primary">Change password</button>
        </form></section>
      <section className="panel"><div className="panel-h"><h2><ShieldCheck size={16} style={{ verticalAlign: -2 }} /> Two-step verification</h2>{me.user.mfa ? <Badge kind="ok">On</Badge> : <Badge>Off</Badge>}</div>
        <div className="panel-b">
          {me.user.mfa ? <button className="btn danger" onClick={disableMfa}>Turn off two-step verification</button> : !mfa ? (
            <><p className="muted">Add a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password) to every sign-in.</p><button className="btn primary" onClick={startMfa}>Set up two-step verification</button></>
          ) : (
            <>
              <p>In your authenticator app, add an account manually with this key:</p>
              <p><code style={{ fontSize: 15, letterSpacing: '0.06em', wordBreak: 'break-all' }}>{mfa.secret.match(/.{1,4}/g).join(' ')}</code></p>
              <Field label="Enter the 6-digit code it shows"><input className="input" style={{ maxWidth: 160 }} inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
              <button className="btn primary" onClick={enableMfa} disabled={code.length !== 6}>Turn on</button>
            </>
          )}
          <hr style={{ border: 0, borderTop: '1px solid var(--line-2)', margin: '18px 0' }} />
          <p className="muted" style={{ fontSize: 13 }}>Lost a device or shared a password? Signing out everywhere ends every active session immediately.</p>
          <button className="btn" onClick={everywhere}>Sign out of all sessions</button>
        </div></section>
    </div>
  );
}

export default function SettingsPage() {
  const me = useMe();
  const [params] = useSearchParams();
  const isAdmin = ['owner', 'admin'].includes(me.user.role);
  const [tab, setTab] = useState(isAdmin && !params.get('changePassword') && !me.user.mustChangePassword ? 'team' : 'account');
  return (
    <div className="content">
      <div className="page-head"><div><h1>{isAdmin ? 'Team & settings' : 'My account'}</h1></div></div>
      {isAdmin && <div className="tabs">{[['team', 'Team'], ['workspace', 'Workspace & plan'], ['account', 'My account']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>}
      {tab === 'team' && <Team />}
      {tab === 'workspace' && <Workspace />}
      {tab === 'account' && <Account />}
    </div>
  );
}
