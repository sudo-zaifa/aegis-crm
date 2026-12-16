import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Flame, Snowflake, RefreshCw, Phone, Mail, Users as UsersIcon, StickyNote } from 'lucide-react';
import { api } from '../lib/api.js';
import { money, ago, cap } from '../lib/format.js';
import { useLoad, Loading, ErrorBox, AiNote, Score, Badge, useToast } from '../components/ui.jsx';
import { BarChart } from '../components/charts.jsx';
import { useMe } from '../App.jsx';
import { useState } from 'react';

const ACT_ICON = { call: Phone, email: Mail, meeting: UsersIcon, note: StickyNote };

export default function Dashboard() {
  const me = useMe();
  const { data, error, loading, reload } = useLoad(() => api.get('/dashboard'));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  if (loading && !data) return <div className="content"><Loading /></div>;
  if (error) return <div className="content"><ErrorBox error={error} /></div>;
  const cur = data.currency;
  const k = data.kpi;
  const canRefresh = ['owner', 'admin', 'manager'].includes(me.user.role) && !me.readOnly;
  const hour = new Date().getHours();

  const refresh = async () => {
    setBusy(true);
    try { await api.post('/ai/refresh'); await reload(); toast('Insights refreshed'); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {me.user.name.split(' ')[0]}</h1>
          <p>{data.atRisk.filter((d) => d.level === 'high').length} deals need attention, {data.overdue.length} tasks are overdue and {data.hotLeads.length} leads are ready for outreach.</p>
        </div>
        {canRefresh && <button className="btn" onClick={refresh} disabled={busy}>{busy ? <span className="spinner" /> : <RefreshCw size={15} />} Recalculate scores</button>}
      </div>

      <div className="ledger" style={{ marginBottom: 18 }}>
        <div><div className="k">Open pipeline</div><div className="v">{money(k.openValue, cur, true)}</div><div className="s">{k.openDeals} open deals</div></div>
        <div><div className="k">AI-weighted forecast</div><div className="v ai">{money(k.weighted, cur, true)}</div><div className="s">Weighted by each deal's win probability</div></div>
        <div><div className="k">Won, all time</div><div className="v">{money(k.wonTotal, cur, true)}</div><div className="s">Win rate {k.winRate}%</div></div>
        <div><div className="k">Contacts</div><div className="v">{k.contacts}</div><div className="s">Average lead score {k.avgScore}</div></div>
        <div><div className="k">Open tasks</div><div className="v">{k.openTasks}</div><div className="s" style={{ color: data.overdue.length ? 'var(--risk)' : undefined }}>{data.overdue.length} overdue</div></div>
      </div>

      <div className="cols">
        <div className="stack">
          <section className="panel">
            <div className="panel-h"><h2>Pipeline by stage</h2><Link to="/app/deals">Open the board</Link></div>
            <div className="panel-b"><BarChart data={data.byStage} valueKey="value" labelKey="stage" currency={cur} highlight={(d) => d.stage === 'lost' ? '#C9D1CF' : d.stage === 'won' ? 'var(--ok)' : undefined} /></div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Deals at risk</h2><Badge kind="ai">Scored on server</Badge></div>
            {data.atRisk.length ? (
              <div className="rows">
                {data.atRisk.map((d) => (
                  <div className="row" key={d.id} style={{ alignItems: 'flex-start' }}>
                    <AlertTriangle size={17} color={d.level === 'high' ? 'var(--risk)' : 'var(--warn)'} style={{ marginTop: 2, flex: 'none' }} />
                    <div className="grow">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                        <Link to={`/app/deals?open=${d.id}`} style={{ fontWeight: 600, color: 'var(--ink)' }}>{d.title}</Link>
                        <b className="num">{money(d.amount, cur)}</b>
                      </div>
                      <div className="muted" style={{ fontSize: 13 }}>{cap(d.stage)} · {d.contact || 'No contact'} · {d.reason}</div>
                      <div style={{ fontSize: 13, marginTop: 4, color: 'var(--ai-ink)' }}>{d.next}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <div className="panel-b muted">No deals are showing risk signals right now.</div>}
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Won revenue, last 6 months</h2></div>
            <div className="panel-b"><BarChart data={data.months} valueKey="won" labelKey="month" currency={cur} height={170} color="var(--ok)" /></div>
          </section>
        </div>

        <div className="stack">
          <AiNote title="Today's focus">
            {data.atRisk[0]
              ? <>Start with <b>{data.atRisk[0].title}</b>. {data.atRisk[0].next}</>
              : data.hotLeads[0] ? <>Call <b>{data.hotLeads[0].name}</b> — your highest-scoring lead ({data.hotLeads[0].score}).</> : 'Log more activity to sharpen recommendations.'}
            <div style={{ marginTop: 8 }}><Link to="/app/ai">Ask Copilot for more</Link></div>
          </AiNote>

          <section className="panel">
            <div className="panel-h"><h2><Flame size={16} style={{ verticalAlign: -2, color: 'var(--risk)' }} /> Hot leads</h2><Link to="/app/contacts?sort=score">All contacts</Link></div>
            <div className="rows">
              {data.hotLeads.map((c) => (
                <div className="row click" key={c.id} style={{ cursor: 'pointer' }} onClick={() => nav(`/app/contacts/${c.id}`)}>
                  <Score value={c.score} />
                  <div className="grow"><div style={{ fontWeight: 600 }}>{c.name}</div><div className="muted ellipsis" style={{ fontSize: 12.5 }}>{c.company} · {c.reason}</div></div>
                </div>
              ))}
              {!data.hotLeads.length && <div className="panel-b muted">No contacts score 60 or higher yet.</div>}
            </div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2><Snowflake size={16} style={{ verticalAlign: -2, color: '#4A7FB5' }} /> Going cold</h2></div>
            <div className="rows">
              {data.stale.slice(0, 5).map((c) => (
                <div className="row" key={c.id}><div className="grow"><Link to={`/app/contacts/${c.id}`} style={{ color: 'var(--ink)', fontWeight: 600 }}>{c.name}</Link><div className="muted" style={{ fontSize: 12.5 }}>{c.company}</div></div><span className="muted" style={{ fontSize: 12.5 }}>{c.days} days</span></div>
              ))}
              {!data.stale.length && <div className="panel-b muted">Everyone has been contacted in the last 30 days.</div>}
            </div>
          </section>

          <section className="panel">
            <div className="panel-h"><h2>Recent activity</h2></div>
            <div className="rows">
              {data.recent.map((a) => {
                const I = ACT_ICON[a.type] || StickyNote;
                return <div className="row" key={a.id}><I size={15} className="muted" /><div className="grow ellipsis"><b>{a.subject}</b>{a.contact && <span className="muted"> · {a.contact}</span>}</div><span className="muted" style={{ fontSize: 12 }}>{ago(a.occurred_at)}</span></div>;
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
