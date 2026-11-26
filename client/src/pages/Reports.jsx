import { useState } from 'react';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useToast } from '../lib/hooks.jsx';
import { addDays, dateToInput, fmtDate, fmtMoney, fmtNum, inputToDate } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Notice, Spinner } from '../components/ui.jsx';

export default function Reports() {
  const { community } = useAuth(), tz = community.timezone, toast = useToast();
  const [from, setFrom] = useState(() => dateToInput(addDays(new Date(), -29, tz), tz)), [to, setTo] = useState(() => dateToInput(new Date(), tz)), [source, setSource] = useState('all');
  const range = { from: inputToDate(from, tz), to: inputToDate(to, tz) && addDays(inputToDate(to, tz), 1, tz), source };
  const valid = range.from && range.to && range.from < range.to;
  const r = useFetch(() => valid ? api('/reports/summary', { query: range }) : Promise.resolve(null), [from, to, source, valid]);
  const d = r.data;
  const csv = () => download('/reports/summary', { ...range, format: 'csv' }, `sparkwatch-report-${from}_${to}.csv`).catch((x) => toast(x.message, 'error'));
  return (
    <div className="stack">
      <section className="card no-print"><div className="form cols">
        <Field label="From"><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To (inclusive)"><input type="date" value={to} min={from} max={dateToInput(new Date(), tz)} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Data"><select value={source} onChange={(e) => setSource(e.target.value)}><option value="all">All readings</option><option value="real">Real only</option><option value="simulated">Simulated only</option></select></Field>
        <div className="row"><button className="btn ghost" onClick={csv} disabled={!valid}>Download CSV</button><button className="btn ghost" onClick={() => window.print()}>Print</button></div></div>
        {!valid && <Notice kind="error">The start date must be before the end date.</Notice>}</section>
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !d ? <Spinner /> : d && <>
        <h2>Usage report: {fmtDate(d.from, tz)} to {fmtDate(addDays(new Date(d.to), -1, tz), tz)}</h2>
        {d.readingsBySource.simulated > 0 && <Notice kind="warn">This report includes {fmtNum(d.readingsBySource.simulated)} simulated readings (synthetic){d.source === 'all' ? '. Switch the Data filter to “Real only” to exclude them.' : '.'}</Notice>}
        <div className="grid g2">{['electricity', 'water'].map((u) => { const s = d[u]; return (
          <section className="card stack" key={u}><h2>{u === 'electricity' ? 'Electricity' : 'Water'}</h2>
            <div className="row" style={{ gap: 22 }}><div className="stat"><b>{fmtNum(s.current.total, 1)} {s.unit}</b><span>total</span></div><div className="stat"><b>{fmtMoney(s.current.cost, s.currency)}</b><span>estimated cost</span></div>
              {s.savedPercent !== null && <div className="stat"><b className={`delta ${s.saved >= 0 ? 'good' : 'bad'}`}>{s.saved >= 0 ? '▼' : '▲'} {fmtNum(Math.abs(s.savedPercent), 1)}%</b><span>vs the previous equal period</span></div>}
              {s.carbonKg !== null && <div className="stat"><b>{fmtNum(s.carbonKg, 0)} kg</b><span>CO₂</span></div>}</div>
            {s.byBuilding.length ? <div className="table-wrap"><table><thead><tr><th>Building</th><th className="right">Usage</th><th className="right">Share</th><th className="right">Cost</th></tr></thead><tbody>{s.byBuilding.map((b) => <tr key={String(b.id)}><td>{b.name}</td><td className="right">{fmtNum(b.total, 1)}</td><td className="right">{b.share}%</td><td className="right">{fmtMoney(b.cost, s.currency)}</td></tr>)}</tbody></table></div> : <Empty title="No usage in this period" />}
            {s.topUnits.length > 0 && <div><h3>Highest-use units</h3><ol>{s.topUnits.map((x) => <li key={String(x.id)}>{x.name}: {fmtNum(x.total, 1)} {s.unit}</li>)}</ol></div>}</section>); })}</div>
        <section className="card stack"><h2>Alerts and data sources</h2>
          <div className="row">{Object.keys(d.alertsByType).length ? Object.entries(d.alertsByType).map(([k, n]) => <Badge key={k}>{k.replace('_', ' ')}: {n}</Badge>) : <span className="muted">No alerts in this period.</span>}</div>
          <div className="row"><span className="muted">Readings by source:</span>{Object.entries(d.readingsBySource).map(([k, n]) => <Badge key={k} kind={k === 'simulated' ? 'sim warn' : ''}>{k}: {fmtNum(n)}</Badge>)}</div></section>
        {d.targets.length > 0 && <section className="card"><h2>Targets in this period</h2><div className="table-wrap"><table><thead><tr><th>Target</th><th>Scope</th><th>Status</th><th className="right">Used / allowed</th></tr></thead><tbody>{d.targets.map((t) => <tr key={t.name + t.building}><td>{t.name}</td><td>{t.building}</td><td>{t.state.replace('_', ' ')}</td><td className="right">{fmtNum(t.used, 0)} / {fmtNum(t.allowed, 0)}</td></tr>)}</tbody></table></div></section>}
        <p className="muted small">Costs are estimates from your slab tariff, applied per meter per calendar month; partial months are billed as they stand. Generated {fmtDate(d.generatedAt, tz)} in {d.timezone}.</p></>}
    </div>
  );
}
