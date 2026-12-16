import { createContext, useContext, useEffect, useState } from 'react';
import { Routes, Route, Navigate, NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, Users, Building2, KanbanSquare, CheckSquare, Sparkles, ShieldCheck, Settings, Menu, Eye } from 'lucide-react';
import { api, session } from './lib/api.js';
import { Loading } from './components/ui.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Contacts from './pages/Contacts.jsx';
import ContactDetail from './pages/ContactDetail.jsx';
import Companies from './pages/Companies.jsx';
import Deals from './pages/Deals.jsx';
import Tasks from './pages/Tasks.jsx';
import AiStudio from './pages/AiStudio.jsx';
import Privacy from './pages/Privacy.jsx';
import SettingsPage from './pages/Settings.jsx';
import ConsoleApp from './console/ConsoleApp.jsx';

const MeCtx = createContext(null);
export const useMe = () => useContext(MeCtx);
export const Logo = ({ size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 4 6.5v8.2C4 22.3 9.1 28 16 30c6.9-2 12-7.7 12-15.3V6.5Z" fill="#fff" fillOpacity=".12" stroke="#fff" strokeOpacity=".35" /><path d="M16 7.5 9 10.2v4.9c0 4.5 3 7.9 7 9.2 4-1.3 7-4.7 7-9.2v-4.9Z" fill="#D9A21B" /></svg>
);

function AppShell() {
  const [me, setMe] = useState(null);
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();

  useEffect(() => {
    // Provider support sessions arrive as a URL fragment (never sent to the server or logged).
    const m = window.location.hash.match(/support=([\w.-]+)/);
    if (m) { session.set('app', m[1]); window.history.replaceState(null, '', window.location.pathname); }
    if (!session.get('app')) { nav('/login', { replace: true }); return; }
    api.get('/auth/me').then(setMe).catch(() => nav('/login', { replace: true }));
    const out = (e) => e.detail === 'app' && nav('/login', { replace: true });
    window.addEventListener('aegis:signed-out', out);
    return () => window.removeEventListener('aegis:signed-out', out);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setOpen(false); }, [loc.pathname]);

  if (!me) return <Loading label="Opening your workspace" />;
  const signOut = () => { session.set('app', null); nav('/login'); };
  const isAdmin = ['owner', 'admin'].includes(me.user.role);

  return (
    <MeCtx.Provider value={{ ...me, refresh: () => api.get('/auth/me').then(setMe) }}>
      <div className="shell">
        <aside className={`side ${open ? 'open' : ''}`}>
          <div className="brand"><Logo /><div>Aegis CRM<small>{me.tenant.name}</small></div></div>
          <nav className="nav" aria-label="Main">
            <NavLink to="/app" end><LayoutDashboard size={17} /> Dashboard</NavLink>
            <NavLink to="/app/contacts"><Users size={17} /> Contacts</NavLink>
            <NavLink to="/app/companies"><Building2 size={17} /> Companies</NavLink>
            <NavLink to="/app/deals"><KanbanSquare size={17} /> Pipeline</NavLink>
            <NavLink to="/app/tasks"><CheckSquare size={17} /> Tasks</NavLink>
            <div className="sep" />
            <NavLink to="/app/ai"><Sparkles size={17} /> AI Studio</NavLink>
            <NavLink to="/app/privacy"><ShieldCheck size={17} /> Privacy Center</NavLink>
            {!me.readOnly && <NavLink to="/app/settings"><Settings size={17} /> {isAdmin ? 'Team & settings' : 'My account'}</NavLink>}
          </nav>
          <div className="side-foot">
            <div className="who">{me.user.name}</div>
            <div style={{ textTransform: 'capitalize' }}>{me.user.role} · {me.tenant.planLabel} plan</div>
            <button onClick={signOut} style={{ marginTop: 6 }}>{me.readOnly ? 'End support session' : 'Sign out'}</button>
          </div>
        </aside>
        <div className="main">
          {me.readOnly && <div className="support-banner"><Eye size={16} /> Provider support session — read-only, personal data masked, every page view is recorded in this workspace's audit log.</div>}
          <div className="topbar mobile-only">
            <button className="btn ghost sm" onClick={() => setOpen(!open)} aria-label="Open menu"><Menu size={18} /></button>
            <span className="ws">{me.tenant.name}</span>
          </div>
          <Outlet />
        </div>
      </div>
    </MeCtx.Provider>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/app" element={<AppShell />}>
        <Route index element={<Dashboard />} />
        <Route path="contacts" element={<Contacts />} />
        <Route path="contacts/:id" element={<ContactDetail />} />
        <Route path="companies" element={<Companies />} />
        <Route path="companies/:id" element={<Companies />} />
        <Route path="deals" element={<Deals />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="ai" element={<AiStudio />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="/console/*" element={<ConsoleApp />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
