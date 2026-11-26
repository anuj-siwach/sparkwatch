import { Link } from 'react-router-dom';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch } from '../lib/hooks.jsx';
import { addDays, fmtMoney, fmtNum, fmtDate } from '../lib/format.js';
import Odometer from '../components/Odometer.jsx';
import UsageChart from '../components/UsageChart.jsx';
import { Badge, Empty, ErrorBox, Notice, Spinner } from '../components/ui.jsx';

function MeterCard({ d, kind }) {
  const e = kind === 'electricity';
  const saved = d.saved, good = saved >= 0;
  return (
    <section className="card meter" aria-label={`${kind} this month`}>
      <div className="row"><h2 className="grow">{e ? 'Electricity' : 'Water'} this month</h2></div>
      <div className="row" style={{ flexWrap: 'nowrap' }}><Odometer value={d.current.total} decimals={e ? 1 : 0} minDigits={e ? 4 : 6} label={`${fmtNum(d.current.total, 1)} ${d.unit}`} /><span className={`plate ${e ? 'e' : 'w'}`}>{d.unit}</span></div>
      {d.previous.total > 0
        ? <p><span className={`delta ${good ? 'good' : 'bad'}`}>{good ? '▼' : '▲'} {fmtNum(Math.abs(saved), e ? 1 : 0)} {d.unit} {good ? 'less' : 'more'}{d.savedPercent !== null && ` (${fmtNum(Math.abs(d.savedPercent), 1)}%)`}</span> <span className="muted">than the same days last month</span></p>
        : <p className="muted">No readings from last month to compare against yet.</p>}
      <div className="row" style={{ gap: 22 }}>
        <div className="stat"><b>{fmtMoney(d.current.cost, d.currency)}</b><span>estimated bill so far</span></div>
        {d.carbonKg !== null && <div className="stat"><b>{fmtNum(d.carbonKg, 0)} kg</b><span>CO₂ from electricity</span></div>}
        {d.previous.total > 0 && <div className="stat"><b className={d.costSaved >= 0 ? 'delta good' : 'delta bad'}>{fmtMoney(Math.abs(d.costSaved), d.currency)}</b><span>{d.costSaved >= 0 ? 'saved' : 'extra'} on cost</span></div>}
      </div>
    </section>
  );
}

export default function Dashboard() {
  const { community, isStaff, isAdmin } = useAuth();
  const tz = community.timezone;
  const [source, setSource] = useState('all');
  const ov = useFetch(() => api('/analytics/overview', { query: { source } }), [source]);
  const alerts = useFetch(() => api('/alerts', { query: { status: 'open', limit: 5 } }), []);
  const targets = useFetch(() => api('/targets'), []);
  const now = new Date();
  const trend = useFetch(async () => {
    const q = { period: 'daily', from: addDays(now, -13, tz), to: now, source };
    const [electricity, water] = await Promise.all([api('/analytics/usage', { query: { ...q, utility: 'electricity' } }), api('/analytics/usage', { query: { ...q, utility: 'water' } })]);
    return { electricity, water };
  }, [source, tz]);

  if (ov.loading && !ov.data) return <Spinner />;
  if (ov.error && !ov.data) return <ErrorBox error={ov.error} retry={ov.reload} />;
  const o = ov.data;
  if (o.meterCount === 0) return <div className="card"><Empty title="No meters to show yet" action={isAdmin ? <Link className="btn" to="/setup">Set up buildings and meters</Link> : null}>{isAdmin ? 'Add your buildings, units and meters, then record or import readings.' : 'You will see your usage here once an admin links a meter to your account.'}</Empty></div>;
  return (
    <div className="stack">
      <div className="row"><p className="muted grow">Month to date from {fmtDate(o.monthStart, tz)}, compared with the same number of days last month.</p>
        <label className="row small"><span>Data</span><select value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 'auto' }}><option value="all">All readings</option><option value="real">Real readings only</option><option value="simulated">Simulated only</option></select></label></div>
      {o.readings.simulated > 0 && source !== 'real' && <Notice kind="warn">This month includes {fmtNum(o.readings.simulated)} simulated reading{o.readings.simulated === 1 ? '' : 's'} (synthetic test data){o.readings.real ? ` alongside ${fmtNum(o.readings.real)} real ones` : ''}. Choose “Real readings only” to leave them out.</Notice>}
      <div className="grid g2"><MeterCard d={o.electricity} kind="electricity" /><MeterCard d={o.water} kind="water" /></div>
      <div className="grid g2">
        {['electricity', 'water'].map((u) => <section key={u} className="card"><h2>{u === 'electricity' ? 'Electricity' : 'Water'}, last 14 days</h2>
          {trend.loading && !trend.data ? <Spinner /> : trend.data?.[u].series.length ? <UsageChart series={trend.data[u].series} period="daily" tz={tz} utility={u} unit={trend.data[u].unit} height={200} /> : <Empty title="No readings in this period" />}</section>)}
      </div>
      <div className="grid g2">
        <section className="card"><div className="row"><h2 className="grow">Open alerts</h2><Link to="/alerts">View all ({o.openAlerts})</Link></div>
          {alerts.loading ? <Spinner /> : alerts.data?.items.length ? alerts.data.items.map((a) => <div key={a._id} className="alert-item" style={{ gridTemplateColumns: 'auto 1fr' }}><Badge kind={a.severity}>{a.severity}</Badge><div><strong>{a.title}</strong><div className="muted small">{a.message}</div></div></div>) : <Empty title="Nothing needs attention">No open alerts right now.</Empty>}</section>
        <section className="card"><div className="row"><h2 className="grow">Saving targets</h2><Link to="/targets">Manage</Link></div>
          {targets.loading ? <Spinner /> : targets.data?.items.length ? targets.data.items.slice(0, 3).map((t) => <div key={t._id} style={{ marginTop: 10 }}><div className="row"><strong className="grow">{t.name}</strong><Badge kind={{ achieved: 'ok', on_track: 'ok', at_risk: 'warn', off_track: 'crit', missed: 'crit' }[t.progress.state]}>{t.progress.state.replace('_', ' ')}</Badge></div>
            <div className="bar" role="progressbar" aria-label={`${t.name}: ${t.progress.percentOfAllowed}% of allowance used`} aria-valuenow={Math.min(100, t.progress.percentOfAllowed || 0)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.min(100, t.progress.percentOfAllowed || 0)}%` }} /></div>
            <div className="muted small">{fmtNum(t.progress.used, 0)} of {fmtNum(t.progress.allowed, 0)} {t.utility === 'water' ? 'L' : 'kWh'} allowed</div></div>) : <Empty title="No targets yet">{isStaff ? 'Create one on the Targets page.' : 'Your facility team has not set any yet.'}</Empty>}</section>
      </div>
    </div>
  );
}
