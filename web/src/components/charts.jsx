// Small hand-built SVG charts (no chart library). Values are labelled directly.
import { money } from '../lib/format.js';

export function BarChart({ data, valueKey, labelKey, currency, height = 200, color = 'var(--accent)', highlight }) {
  const w = 560, pad = { l: 8, r: 8, t: 22, b: 26 };
  const max = Math.max(1, ...data.map((d) => d[valueKey]));
  const bw = (w - pad.l - pad.r) / data.length;
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${height}`} width="100%" role="img" aria-label="Bar chart">
      <line x1={pad.l} x2={w - pad.r} y1={height - pad.b} y2={height - pad.b} stroke="var(--line)" />
      {data.map((d, i) => {
        const h = ((height - pad.t - pad.b) * d[valueKey]) / max;
        const x = pad.l + i * bw + bw * 0.18, y = height - pad.b - h;
        const c = highlight?.(d) || color;
        return (
          <g key={i}>
            <rect x={x} y={y} width={bw * 0.64} height={Math.max(h, d[valueKey] ? 2 : 0)} rx="3" fill={c}>
              <title>{`${d[labelKey]}: ${currency ? money(d[valueKey], currency) : d[valueKey]}`}</title>
            </rect>
            {d[valueKey] > 0 && <text x={x + bw * 0.32} y={y - 6} textAnchor="middle" style={{ fill: 'var(--ink-2)', fontWeight: 600 }}>{currency ? money(d[valueKey], currency, true) : d[valueKey]}</text>}
            <text x={x + bw * 0.32} y={height - 8} textAnchor="middle" style={{ textTransform: 'capitalize' }}>{d[labelKey]}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function LineChart({ data, series, height = 190 }) {
  const w = 560, pad = { l: 28, r: 10, t: 14, b: 24 };
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.key])));
  const x = (i) => pad.l + (i * (w - pad.l - pad.r)) / Math.max(1, data.length - 1);
  const y = (v) => height - pad.b - ((height - pad.t - pad.b) * v) / max;
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${height}`} width="100%" role="img" aria-label="Line chart">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={pad.l} x2={w - pad.r} y1={y(max * f)} y2={y(max * f)} stroke="var(--line-2)" /><text x={pad.l - 6} y={y(max * f) + 4} textAnchor="end">{Math.round(max * f)}</text></g>)}
      {series.map((s) => (
        <g key={s.key}>
          <polyline fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" points={data.map((d, i) => `${x(i)},${y(d[s.key])}`).join(' ')} />
          {data.map((d, i) => <circle key={i} cx={x(i)} cy={y(d[s.key])} r="2.6" fill={s.color}><title>{`${d.day}: ${d[s.key]} ${s.label}`}</title></circle>)}
        </g>
      ))}
      {data.map((d, i) => i % 2 === 0 && <text key={i} x={x(i)} y={height - 6} textAnchor="middle">{d.day}</text>)}
    </svg>
  );
}

export function StackBar({ parts }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div>
      <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', background: 'var(--line-2)' }}>
        {parts.map((p) => <div key={p.label} title={`${p.label}: ${p.value}`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />)}
      </div>
      <div className="legend" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        {parts.map((p) => <span key={p.label}><i style={{ background: p.color }} />{p.label} <b>{p.value}</b></span>)}
      </div>
    </div>
  );
}
