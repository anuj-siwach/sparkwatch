import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useToast, useTree } from '../lib/hooks.jsx';
import { addDays, dateToInput, fmtDateTime, fmtNum, inputToDate } from '../lib/format.js';
import { Empty, ErrorBox, Field, Notice, Pagination, SourceBadge, Spinner, Tabs } from '../components/ui.jsx';

function AddReading({ onDone }) {
  const { community } = useAuth(), tz = community.timezone, toast = useToast();
  const meters = useFetch(() => api('/structure/meters', { query: { limit: 100 } }), []);
  const [meter, setMeter] = useState(''), [value, setValue] = useState(''), [note, setNote] = useState('');
  const [ts, setTs] = useState(() => dateToInput(new Date(), tz, true));
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  const items = meters.data?.items || [], m = items.find((x) => x._id === meter);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/readings', { method: 'POST', body: { meter, value: Number(value), timestamp: inputToDate(ts, tz).toISOString(), note: note || undefined } });
      toast('Reading saved'); setValue(''); setNote(''); onDone();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  if (meters.loading) return <Spinner />;
  if (!items.length) return <Empty title="No meters available">{'Ask an admin to add a meter (and link it to your unit) before recording readings.'}</Empty>;
  return (
    <form className="form" onSubmit={submit} style={{ maxWidth: 520 }}>
      <Field label="Meter"><select required value={meter} onChange={(e) => setMeter(e.target.value)}><option value="">Choose a meter…</option>{items.map((x) => <option key={x._id} value={x._id}>{x.name} ({x.serial})</option>)}</select></Field>
      <Field label={`Consumption${m ? ` (${m.unitOfMeasure})` : ''}`} hint="Amount used during the interval starting at the time below, not the meter's running total."><input type="number" required min="0" step="any" value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" /></Field>
      <Field label={`Interval start (${tz})`}><input type="datetime-local" required value={ts} max={dateToInput(new Date(), tz, true)} onChange={(e) => setTs(e.target.value)} /></Field>
      <Field label="Note (optional)"><input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {err && <Notice kind="error">{err.message}</Notice>}
      <div><button className="btn" disabled={busy || !meter}>{busy ? 'Saving…' : 'Save reading'}</button></div>
    </form>
  );
}

function ImportCsv({ onDone }) {
  const toast = useToast();
  const batches = useFetch(() => api('/readings/imports', { query: { limit: 5 } }), []);
  const meters = useFetch(() => api('/structure/meters', { query: { limit: 100 } }), []);
  const [file, setFile] = useState(null), [meter, setMeter] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null), [res, setRes] = useState(null);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr(null); setRes(null);
    const form = new FormData(); form.append('file', file); if (meter) form.append('meter', meter);
    try { const r = await api('/readings/import', { method: 'POST', form }); setRes(r); toast(`Imported ${r.batch.counts.inserted} readings`); batches.reload(); onDone(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <div className="stack">
      <form className="form" onSubmit={submit} style={{ maxWidth: 560 }}>
        <p className="muted">Upload a CSV with the columns <code>meter,timestamp,value</code>. <code>meter</code> is the meter serial. Timestamps are ISO 8601; without a time zone they are read in your community’s zone. Re-uploading the same file is safe: existing readings are skipped, never overwritten.</p>
        <button type="button" className="btn ghost sm" style={{ width: 'fit-content' }} onClick={() => download('/readings/template.csv', null, 'sparkwatch-readings-template.csv').catch((x) => setErr(x))}>Download template</button>
        <Field label="CSV file (max 5 MB, 50,000 rows)"><input type="file" accept=".csv,text/csv" required onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
        <Field label="Single meter (optional)" hint="Choose one if your file has only timestamp,value columns."><select value={meter} onChange={(e) => setMeter(e.target.value)}><option value="">Use the meter column</option>{(meters.data?.items || []).map((x) => <option key={x._id} value={x._id}>{x.name} ({x.serial})</option>)}</select></Field>
        {err && <Notice kind="error">{err.message}</Notice>}
        <div><button className="btn" disabled={busy || !file}>{busy ? 'Importing…' : 'Import readings'}</button></div>
      </form>
      {res && <div className="card stack"><h3>Import result</h3>
        <div className="row" style={{ gap: 20 }}>{[['received', 'rows read'], ['inserted', 'saved'], ['duplicates', 'already existed'], ['invalid', 'rejected']].map(([k, l]) => <div className="stat" key={k}><b>{fmtNum(res.batch.counts[k])}</b><span>{l}</span></div>)}</div>
        {res.alertsCreated > 0 && <Notice kind="warn">{res.alertsCreated} new alert{res.alertsCreated === 1 ? '' : 's'} detected from this data. See the Alerts page.</Notice>}
        {res.batch.rowErrors.length > 0 && <div className="table-wrap"><table><thead><tr><th>Row</th><th>Problem</th></tr></thead><tbody>{res.batch.rowErrors.map((e) => <tr key={e.row}><td>{e.row}</td><td>{e.message}</td></tr>)}</tbody></table>{res.batch.counts.invalid > res.batch.rowErrors.length && <p className="muted small">Showing the first {res.batch.rowErrors.length} problems.</p>}</div>}</div>}
      <div className="card"><h3>Recent imports and simulator runs</h3>
        {batches.data?.items.length ? <div className="table-wrap"><table><thead><tr><th>When</th><th>Source</th><th>File</th><th className="right">Saved</th><th className="right">Skipped</th><th className="right">Rejected</th></tr></thead>
          <tbody>{batches.data.items.map((b) => <tr key={b._id}><td>{fmtDateTime(b.createdAt)}</td><td><SourceBadge source={b.source} /></td><td>{b.filename || '–'}</td><td className="right">{b.counts.inserted}</td><td className="right">{b.counts.duplicates}</td><td className="right">{b.counts.invalid}</td></tr>)}</tbody></table></div> : <Empty title="No imports yet" />}</div>
    </div>
  );
}

function Devices() {
  const { isAdmin } = useAuth();
  const url = `${location.origin}/api/ingest/iot`;
  const curl = `curl -X POST ${url} \\\n  -H "Content-Type: application/json" \\\n  -H "X-Meter-Key: <meterId>.<secret>" \\\n  -d '{"readings":[{"timestamp":"2026-11-25T14:00:00+05:30","value":0.42}]}'`;
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <p>Smart meters, gateways or scripts can push readings over HTTPS. Each meter has its own device key, so one leaked key only affects one meter.</p>
      <ul><li>Send up to 500 readings per request. <code>value</code> is consumption during the interval starting at <code>timestamp</code>.</li><li>Duplicates are skipped, bad rows are reported back in the response, and nothing is overwritten.</li><li>Keys are shown once, when a meter is created or its key is rotated. {isAdmin ? <>Manage them on <Link to="/setup">Setup</Link>.</> : 'Ask an admin if you need one.'}</li></ul>
      <pre>{curl}</pre>
      <Notice>Only HTTP ingestion is built in. A native MQTT/broker bridge is not included; a gateway can translate MQTT to this endpoint.</Notice>
    </div>
  );
}

function Simulator({ onDone }) {
  const { community } = useAuth(), toast = useToast(), tree = useTree();
  const [f, setF] = useState({ building: '', days: 30, intervalMinutes: 60, anomalies: true });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null), [res, setRes] = useState(null);
  async function run(quick) {
    setBusy(true); setErr(null); setRes(null);
    const now = new Date();
    const body = quick ? { building: f.building || undefined } : { building: f.building || undefined, from: addDays(now, -Number(f.days), community.timezone), to: now, intervalMinutes: Number(f.intervalMinutes), anomalies: f.anomalies };
    try { const r = await api('/simulator/run', { method: 'POST', body }); setRes(r); toast(`Generated ${r.batch.counts.inserted} simulated readings`); onDone(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <Notice kind="warn">Simulated readings are synthetic. They are stored with the source “simulated”, shown with a badge, and can be filtered out of every chart. They are never converted into real readings.</Notice>
      <div className="form">
        <Field label="Building"><select value={f.building} onChange={(e) => setF({ ...f, building: e.target.value })}><option value="">All buildings</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>
        <div className="form cols">
          <Field label="History to generate"><select value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}>{[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select></Field>
          <Field label="Interval"><select value={f.intervalMinutes} onChange={(e) => setF({ ...f, intervalMinutes: e.target.value })}><option value={60}>Hourly</option><option value={30}>Every 30 min</option><option value={15}>Every 15 min</option></select></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.anomalies} onChange={(e) => setF({ ...f, anomalies: e.target.checked })} />Include some wasteful behaviour (night-time use, leaks, spikes) so alerts have something to find</label>
        {err && <Notice kind="error">{err.message}</Notice>}
        <div className="row"><button className="btn" disabled={busy} onClick={() => run(false)}>{busy ? 'Generating…' : 'Generate history'}</button><button className="btn ghost" disabled={busy} onClick={() => run(true)} title="Fills the last 24 hours up to now; safe to repeat">Fill up to now</button></div>
        {res && <Notice kind="ok">Created {res.batch.counts.inserted} readings ({res.batch.counts.duplicates} already existed){res.alertsCreated ? `, ${res.alertsCreated} new alerts` : ''}.</Notice>}
      </div>
    </div>
  );
}

function History({ refreshKey }) {
  const { community, isStaff } = useAuth(), toast = useToast();
  const [page, setPage] = useState(1), [source, setSource] = useState('');
  const r = useFetch(() => api('/readings', { query: { page, limit: 15, source } }), [page, source, refreshKey]);
  async function del(id) { if (!confirm('Delete this reading? This cannot be undone.')) return; try { await api(`/readings/${id}`, { method: 'DELETE' }); toast('Reading deleted'); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  return (
    <section className="card">
      <div className="row"><h2 className="grow">Recent readings</h2><select aria-label="Filter by source" style={{ width: 'auto' }} value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }}><option value="">All sources</option>{['manual', 'csv', 'iot', 'simulated'].map((s) => <option key={s}>{s}</option>)}</select></div>
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : r.data?.items.length ? <><div className="table-wrap"><table><thead><tr><th>Interval start</th><th>Meter</th><th className="right">Value</th><th>Source</th>{isStaff && <th><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>{r.data.items.map((x) => <tr key={x._id}><td>{fmtDateTime(x.ts, community.timezone)}</td><td>{x.meter?.name}</td><td className="right">{fmtNum(x.value, 3)} {x.unit}</td><td><SourceBadge source={x.source} /></td>{isStaff && <td className="right"><button className="btn sm danger" onClick={() => del(x._id)}>Delete</button></td>}</tr>)}</tbody></table></div><Pagination data={r.data} onPage={setPage} /></> : <Empty title="No readings yet">Add one above, import a CSV, or generate simulated data.</Empty>}
    </section>
  );
}

export default function Readings() {
  const { isStaff } = useAuth();
  const [tab, setTab] = useState('add'), [key, setKey] = useState(0);
  const bump = () => setKey((k) => k + 1);
  const tabs = [['add', 'Add a reading'], ...(isStaff ? [['csv', 'Import CSV'], ['devices', 'Connect devices'], ['sim', 'Simulator']] : [])];
  return (
    <div className="stack">
      <section className="card stack"><Tabs value={tab} onChange={setTab} tabs={tabs} />
        {tab === 'add' && <AddReading onDone={bump} />}{tab === 'csv' && <ImportCsv onDone={bump} />}{tab === 'devices' && <Devices />}{tab === 'sim' && <Simulator onDone={bump} />}</section>
      <History refreshKey={key} />
    </div>
  );
}
