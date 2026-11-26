import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useTree } from '../lib/hooks.jsx';
import { addDays, fmtBucket, fmtMoney, fmtNum, inputToDate, dateToInput } from '../lib/format.js';
import UsageChart from '../components/UsageChart.jsx';
import { Badge, Empty, ErrorBox, Field, Notice, Segmented, Spinner } from '../components/ui.jsx';

export default function Usage() {
  const { community, user } = useAuth();
  const tz = community.timezone;
  const tree = useTree();
  const [utility, setUtility] = useState('electricity');
  const [period, setPeriod] = useState('daily');
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [building, setBuilding] = useState(''), [unit, setUnit] = useState('');
  const [source, setSource] = useState('all'), [groupBy, setGroupBy] = useState('building');

  const range = useMemo(() => {
    const f = from ? inputToDate(from, tz) : undefined, t = to ? addDays(inputToDate(to, tz), 1, tz) : undefined; // "to" date is inclusive
    return { from: f, to: t };
  }, [from, to, tz]);
  const bad = range.from && range.to && range.from >= range.to;
  const filters = { utility, building, unit, source };
  const usage = useFetch(() => bad ? Promise.resolve(null) : api('/analytics/usage', { query: { ...filters, period, ...range } }), [utility, period, range.from?.getTime(), range.to?.getTime(), building, unit, source, bad]);
  const u = usage.data;
  const bd = useFetch(() => u ? api('/analytics/breakdown', { query: { ...filters, groupBy, from: u.from, to: u.to } }) : Promise.resolve(null), [u?.from, u?.to, utility, groupBy, building, unit, source]);
  const units = tree.units.filter((x) => !building || String(x.building) === building);
  const maxShare = Math.max(1, ...(bd.data?.items.map((i) => i.share) || [1]));

  return (
    <div className="stack">
      <section className="card stack">
        <div className="row">
          <Segmented label="Utility" value={utility} onChange={setUtility} options={[['electricity', 'Electricity'], ['water', 'Water']]} />
          <Segmented label="Period" value={period} onChange={setPeriod} options={[['hourly', 'Hourly'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly']]} />
        </div>
        <div className="form cols">
          <Field label="From"><input type="date" value={from} max={to || dateToInput(new Date(), tz)} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To (inclusive)"><input type="date" value={to} min={from} max={dateToInput(new Date(), tz)} onChange={(e) => setTo(e.target.value)} /></Field>
          {user.role !== 'resident' && <Field label="Building"><select value={building} onChange={(e) => { setBuilding(e.target.value); setUnit(''); }}><option value="">All buildings</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>}
          {user.role !== 'resident' && <Field label="Unit"><select value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">All units</option>{units.map((x) => <option key={x._id} value={x._id}>{x.buildingName} · {x.name}</option>)}</select></Field>}
          <Field label="Data"><select value={source} onChange={(e) => setSource(e.target.value)}><option value="all">All readings</option><option value="real">Real only</option><option value="simulated">Simulated only</option></select></Field>
          {(from || to) && <button className="btn ghost" onClick={() => { setFrom(''); setTo(''); }}>Reset dates</button>}
        </div>
        {!from && !to && <p className="muted small">Showing the default range for {period} view. Pick dates to change it.</p>}
        {bad && <Notice kind="error">The start date must be before the end date.</Notice>}
      </section>

      <ErrorBox error={usage.error} retry={usage.reload} />
      {usage.loading && !u ? <Spinner /> : u && (
        <>
          {u.summary.simulatedReadings > 0 && <Notice kind="warn">{fmtNum(u.summary.simulatedReadings)} of {fmtNum(u.summary.readings)} readings in this view are simulated (synthetic). {u.summary.realReadings === 0 ? 'Everything shown is simulated.' : 'Use the Data filter to separate them.'}</Notice>}
          <div className="grid g4">
            <div className="card stat"><b>{fmtNum(u.summary.total, 1)} {u.unit}</b><span>total in range</span></div>
            <div className="card stat"><b>{fmtNum(u.summary.average, 1)} {u.unit}</b><span>average per {period.replace('ly', '').replace('dai', 'day')}</span></div>
            <div className="card stat"><b>{u.summary.peak ? fmtNum(u.summary.peak.total, 1) : '–'} {u.unit}</b><span>{u.summary.peak ? `peak, ${fmtBucket(u.summary.peak.start, period, tz)}` : 'peak'}</span></div>
            <div className="card stat"><b>{fmtMoney(u.summary.cost, u.currency)}</b><span>estimated cost (slab tariff, per meter per month)</span></div>
          </div>
          <section className="card">
            <h2>{utility === 'electricity' ? 'Electricity' : 'Water'} usage, {period}</h2>
            {u.series.length ? <>
              <UsageChart series={u.series} period={period} tz={tz} utility={utility} unit={u.unit} />
              <p className="muted small">Periods without readings are left out rather than filled in. Totals only include readings that exist.</p>
              <details><summary>View values as a table</summary><div className="table-wrap"><table><thead><tr><th>Period starting</th><th className="right">Usage ({u.unit})</th><th className="right">Readings</th></tr></thead>
                <tbody>{u.series.map((s) => <tr key={s.start}><td>{fmtBucket(s.start, period, tz)}</td><td className="right">{fmtNum(s.total, 2)}</td><td className="right">{s.readings}{s.simulatedReadings > 0 && <> <Badge kind="sim warn">{s.simulatedReadings} sim</Badge></>}</td></tr>)}</tbody></table></div></details>
            </> : <Empty title="No readings in this range">Try a wider date range, another period, or add readings on the Readings page.</Empty>}
          </section>
          {user.role !== 'resident' && <section className="card">
            <div className="row"><h2 className="grow">Where it goes</h2><Segmented label="Group by" value={groupBy} onChange={setGroupBy} options={[['building', 'Building'], ['floor', 'Floor'], ['unit', 'Unit'], ['meter', 'Meter']]} /></div>
            {bd.loading && !bd.data ? <Spinner /> : bd.data?.items.length ? <div className="table-wrap"><table><thead><tr><th>Name</th><th className="right">Usage ({u.unit})</th><th className="right">Est. cost</th><th style={{ width: '30%' }}>Share</th></tr></thead>
              <tbody>{bd.data.items.map((i) => <tr key={String(i.id)}><td>{i.name}</td><td className="right">{fmtNum(i.total, 1)}</td><td className="right">{fmtMoney(i.cost, bd.data.currency)}</td><td><div className="row" style={{ flexWrap: 'nowrap' }}><div className={`bar ${utility === 'electricity' ? 'e' : 'w'}`} style={{ flex: 1 }}><i style={{ width: `${(i.share / maxShare) * 100}%` }} /></div><span className="small" style={{ width: 48, textAlign: 'right' }}>{i.share}%</span></div></td></tr>)}</tbody></table></div> : <Empty title="Nothing to break down" />}
          </section>}
        </>
      )}
    </div>
  );
}
