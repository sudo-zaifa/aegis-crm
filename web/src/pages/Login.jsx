import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api, session } from '../lib/api.js';
import { Logo } from '../App.jsx';

export default function Login() {
  const [params] = useSearchParams();
  const [f, setF] = useState({ workspace: params.get('workspace') || '', email: '', password: '', totp: '' });
  const [mfa, setMfa] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await api.post('/auth/login', f);
      if (r.mfaRequired) { setMfa(true); return; }
      session.set('app', r.token);
      nav(r.mustChangePassword ? '/app/settings?changePassword=1' : '/app');
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  const fillDemo = () => setF({ workspace: 'margalla', email: 'sara@margalla.demo', password: 'Demo#2026pass', totp: '' });

  return (
    <div className="auth">
      <div className="auth-art">
        <Link to="/" className="brand" style={{ padding: 0 }}><Logo size={30} /> Aegis CRM</Link>
        <div>
          <h1>Know which deal needs you today.</h1>
          <p>Sign in to your company's workspace. Your data is isolated from every other client and encrypted with a key unique to your workspace.</p>
        </div>
        <p style={{ fontSize: 13 }}>Provider staff? <Link to="/console/login" style={{ color: '#F3D98B' }}>Use the provider console</Link>.</p>
      </div>
      <div className="auth-form">
        <form onSubmit={submit} noValidate>
          <h2 style={{ fontSize: 22, marginBottom: 18 }}>Sign in</h2>
          {err && <div className="alert" role="alert">{err}</div>}
          {!mfa ? (
            <>
              <div className="field"><label htmlFor="ws">Workspace ID</label><input id="ws" className="input" value={f.workspace} onChange={set('workspace')} autoComplete="organization" placeholder="e.g. margalla" required /></div>
              <div className="field"><label htmlFor="em">Email</label><input id="em" className="input" type="email" value={f.email} onChange={set('email')} autoComplete="username" required /></div>
              <div className="field"><label htmlFor="pw">Password</label><input id="pw" className="input" type="password" value={f.password} onChange={set('password')} autoComplete="current-password" required /></div>
            </>
          ) : (
            <div className="field"><label htmlFor="totp">Authentication code</label><input id="totp" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={f.totp} onChange={set('totp')} autoFocus /><span className="hint">Enter the 6-digit code from your authenticator app.</span></div>
          )}
          <button className="btn primary" style={{ width: '100%', justifyContent: 'center', height: 40 }} disabled={busy}>{busy ? <span className="spinner" /> : mfa ? 'Verify code' : 'Sign in'}</button>
          <div className="demo-box">
            Demo workspace: <code>margalla</code> · <code>sara@margalla.demo</code> · <code>Demo#2026pass</code>
            <div style={{ marginTop: 8 }}><button type="button" className="btn sm" onClick={fillDemo}>Fill in demo details</button></div>
          </div>
        </form>
      </div>
    </div>
  );
}
