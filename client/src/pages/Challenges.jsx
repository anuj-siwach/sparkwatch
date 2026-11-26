import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useToast } from '../lib/hooks.jsx';
import { addDays, dateToInput, fmtDate, fmtNum, inputToDate } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Notice, Spinner } from '../components/ui.jsx';

export default function Challenges() {
  const { isStaff, community } = useAuth(), tz = community.timezone, toast = useToast();
  const r = useFetch(() => api('/challenges'), []);
  const [f, setF] = useState({ title: '', description: '', utility: 'electricity', groupBy: 'building', start: dateToInput(new Date(), tz), end: dateToInput(addDays(new Date(), 14, tz), tz) });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(null);
  async function create(e) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/challenges', { method: 'POST', body: { title: f.title, description: f.description || undefined, utility: f.utility, groupBy: f.groupBy, startDate: inputToDate(f.start, tz), endDate: addDays(inputToDate(f.end, tz), 1, tz) } }); toast('Challenge created'); setF({ ...f, title: '', description: '' }); r.reload(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  }
  async function del(id) { if (!confirm('Delete this challenge?')) return; try { await api(`/challenges/${id}`, { method: 'DELETE' }); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  return (
    <div className="stack">
      {isStaff && <section className="card"><h2>New eco challenge</h2><form className="form" onSubmit={create}><div className="form cols">
        <Field label="Title"><input required minLength={2} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Lights-out fortnight" /></Field>
        <Field label="Utility"><select value={f.utility} onChange={(e) => setF({ ...f, utility: e.target.value })}><option value="electricity">Electricity</option><option value="water">Water</option></select></Field>
        <Field label="Compete as"><select value={f.groupBy} onChange={(e) => setF({ ...f, groupBy: e.target.value })}><option value="building">Buildings / wings</option><option value="floor">Floors</option></select></Field>
        <Field label="Starts"><input type="date" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="Ends (inclusive)"><input type="date" required value={f.end} min={f.start} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field></div>
        <Field label="Description (optional)"><input maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        {err && <Notice kind="error">{err.message}</Notice>}<div><button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create challenge'}</button></div></form></section>}
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : r.data?.items.length ? r.data.items.map((c) => { const s = c.standings; return (
        <section className="card stack" key={c._id}>
          <div className="row"><h2 className="grow">{c.title}</h2><Badge kind={s.state === 'active' ? 'ok' : 'info'}>{s.state}</Badge></div>
          <p className="muted small">{c.utility} · by {c.groupBy} · {fmtDate(c.startDate, tz)} to {fmtDate(addDays(new Date(c.endDate), -1, tz), tz)}{c.description && ` · ${c.description}`}</p>
          {s.state === 'upcoming' ? <Empty title="Not started yet" /> : s.groups.length ? <div className="table-wrap"><table><thead><tr><th>Rank</th><th>{c.groupBy === 'floor' ? 'Floor' : 'Building'}</th><th className="right">Used</th><th className="right">Expected at the old rate</th><th className="right">Change</th></tr></thead>
            <tbody>{s.groups.map((g) => <tr key={g.id}><td>{g.rank ? `#${g.rank}` : '–'}</td><td>{g.name}</td><td className="right">{fmtNum(g.used, 1)}</td><td className="right">{fmtNum(g.baseline, 1)}</td><td className="right">{g.reductionPercent === null ? <span className="muted">not enough data</span> : <span className={`delta ${g.reductionPercent >= 0 ? 'good' : 'bad'}`}>{g.reductionPercent >= 0 ? '▼' : '▲'} {fmtNum(Math.abs(g.reductionPercent), 1)}%</span>}</td></tr>)}</tbody></table></div> : <Empty title="No readings yet">Standings appear once there are readings in the challenge period and the period before it.</Empty>}
          <p className="muted small">Ranked by the drop in average usage rate compared with an equally long period before the challenge started.</p>
          {isStaff && <div><button className="btn sm danger" onClick={() => del(c._id)}>Delete</button></div>}</section>); }) : <div className="card"><Empty title="No challenges yet">{isStaff ? 'Create one above to get wings and floors competing.' : 'Challenges will show up here.'}</Empty></div>}
    </div>
  );
}
