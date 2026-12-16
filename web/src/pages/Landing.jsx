import { Link } from 'react-router-dom';
import { Logo } from '../App.jsx';

export default function Landing() {
  return (
    <div className="landing">
      <header className="land-top">
        <div className="brand" style={{ color: 'var(--ink)', padding: 0 }}>
          <span style={{ background: 'var(--side)', borderRadius: 8, padding: 4, display: 'inline-flex' }}><Logo size={24} /></span> Aegis CRM
        </div>
        <div className="btn-row">
          <Link className="btn ghost" to="/console/login">Provider console</Link>
          <Link className="btn primary" to="/login">Sign in to your workspace</Link>
        </div>
      </header>

      <section className="land-hero">
        <div>
          <h1>Customer relationships, with your clients' data kept theirs.</h1>
          <p className="lede">Aegis is a multi-tenant CRM with AI built in: lead scoring, deal-risk alerts, meeting summaries and email drafts. Personal data is encrypted per workspace, and it's redacted before any external model sees it.</p>
          <div className="btn-row">
            <Link className="btn primary" to="/login?workspace=margalla">Open the demo workspace</Link>
            <Link className="btn" to="/console/login">See the provider view</Link>
          </div>
        </div>

        <div className="flow" aria-label="How an AI request is handled">
          <div className="step"><span>1</span><div><b>A rep asks Copilot about a deal</b><span>“Draft a follow-up to Ayesha Khan at Potohar Textiles — she mentioned budget concerns.”</span></div></div>
          <div className="step"><span>2</span><div><b>Aegis pseudonymises it on the server</b><div className="redline">Draft a follow-up to [PERSON_1] at [COMPANY_1] — she mentioned budget concerns.</div></div></div>
          <div className="step"><span>3</span><div><b>The model only sees tokens</b><span>Or nothing at all, if the workspace runs AI in on-server mode.</span></div></div>
          <div className="step"><span>4</span><div><b>Names are restored for the rep, and the request is logged</b><span>The audit log records the feature used and how many items were redacted.</span></div></div>
        </div>
      </section>

      <section className="land-split">
        <div><h3>For your clients' teams</h3><p>Contacts, companies, a drag-and-drop pipeline and tasks. Copilot answers “which deals are slipping?” from live data and explains every score it gives.</p></div>
        <div><h3>For you, the provider</h3><p>Provision up to 100 client workspaces and manage plans, usage, billing status and security alerts. You never see their customers' records.</p></div>
        <div><h3>For the compliance review</h3><p>Data stays separated by workspace and encrypted with AES-256-GCM. Support access is approved by the client and time-limited. Exports, erasure requests, retention rules and a full audit trail are built in.</p></div>
      </section>
    </div>
  );
}
