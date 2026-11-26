import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useToast, useTree } from '../lib/hooks.jsx';
import { addDays, dateToInput, fmtDate, fmtNum, inputToDate } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Notice, Spinner } from '../components/ui.jsx';

const STATE = { achieved: ['ok', 'Achieved'], on_track: ['ok', 'On track'], in_progress: ['info', 'Just started'], at_risk: ['warn', 'At risk'], off_track: ['crit', 'Off track'], missed: ['crit', 'Missed'], upcoming: ['info', 'Upcoming'] };

export default function Targets() {
  const { isStaff, community } = useAuth(), tz = community.timezone, toast = useToast(), tree = useTree();
  const r = useFetch(() => api('/targets'), []);
  const today = dateToInput(new Date(), tz);
  const [f, setF] = useState({ name: '', utility: 'electricity', building: '', start: today, end: dateToInput(addDays(new Date(), 30, tz), tz), reduction: 10, baseline: '' });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  async function create(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/targets', { method: 'POST', body: { name: f.name, utility: f.utility, building: f.building || null, startDate: inputToDate(f.start, tz), endDate: addDays(inputToDate(f.end, tz), 1, tz), reductionPercent: Number(f.reduction), baseline: f.baseline ? Number(f.baseline) : undefined } });
      toast('Target created'); setF({ ...f, name: '', baseline: '' }); r.reload();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  async function del(id) { if (!confirm('Delete this target?')) return; try { await api(`/targets/${id}`, { method: 'DELETE' }); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  return (
    <div className="stack">
      {isStaff && <section className="card"><h2>New saving target</h2>
        <form className="form" onSubmit={create}><div className="form cols">
          <Field label="Name"><input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Cut hostel power use" /></Field>
          <Field label="Utility"><select value={f.utility} onChange={(e) => setF({ ...f, utility: e.target.value })}><option value="electricity">Electricity</option><option value="water">Water</option></select></Field>
          <Field label="Scope"><select value={f.building} onChange={(e) => setF({ ...f, building: e.target.value })}><option value="">Whole community</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>
          <Field label="Starts"><input type="date" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
          <Field label="Ends (inclusive)"><input type="date" required value={f.end} min={f.start} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
          <Field label="Reduce by (%)"><input type="number" required min="1" max="90" value={f.reduction} onChange={(e) => setF({ ...f, reduction: e.target.value })} /></Field>
          <Field label="Baseline (optional)" hint="Usage to beat over the whole period. Blank uses the period just before."><input type="number" min="0.001" step="any" value={f.baseline} onChange={(e) => setF({ ...f, baseline: e.target.value })} /></Field></div>
          {err && <Notice kind="error">{err.message}</Notice>}<div><button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create target'}</button></div></form></section>}
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : r.data?.items.length ? <div className="grid g2">{r.data.items.map((t) => { const p = t.progress, u = t.utility === 'water' ? 'L' : 'kWh', [k, label] = STATE[p.state], pct = Math.min(100, p.percentOfAllowed || 0); return (
        <section className="card stack" key={t._id}>
          <div className="row"><h2 className="grow">{t.name}</h2><Badge kind={k}>{label}</Badge></div>
          <p className="muted small">{t.utility} · {t.building?.name || 'Whole community'} · {fmtDate(t.startDate, tz)} to {fmtDate(addDays(new Date(t.endDate), -1, tz), tz)} · cut by {t.reductionPercent}% from a baseline of {fmtNum(t.baseline, 0)} {u}{t.baselineSource === 'previous_period' ? ' (previous period)' : ''}</p>
          <div className={`bar ${pct >= 100 ? 'crit' : t.utility === 'water' ? 'w' : 'e'}`} role="progressbar" aria-label={`${pct}% of allowance used`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
          <div className="row" style={{ gap: 20 }}><div className="stat"><b>{fmtNum(p.used, 0)} {u}</b><span>used so far</span></div><div className="stat"><b>{fmtNum(p.allowed, 0)} {u}</b><span>allowed in total</span></div><div className="stat"><b>{p.projected === null ? '–' : `${fmtNum(p.projected, 0)} ${u}`}</b><span>projected at this pace</span></div></div>
          <p className="muted small">{p.elapsedPercent}% of the period has passed.{p.dataThrough ? ` Readings counted up to ${fmtDate(p.dataThrough, tz)}.` : ' No readings in this period yet.'}</p>
          {isStaff && <div><button className="btn sm danger" onClick={() => del(t._id)}>Delete</button></div>}
        </section>); })}</div> : <div className="card"><Empty title="No targets yet">{isStaff ? 'Create one above to start tracking progress.' : 'Your facility team has not set any targets.'}</Empty></div>}
    </div>
  );
}
