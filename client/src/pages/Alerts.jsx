import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useFetch, useToast, useTree } from '../lib/hooks.jsx';
import { fmtDateTime, fmtNum } from '../lib/format.js';
import { Badge, Empty, ErrorBox, Field, Notice, Pagination, Spinner, Tabs } from '../components/ui.jsx';

const TYPES = { threshold: 'Daily limit', spike: 'Sudden spike', night_usage: 'Night-time use', leak: 'Possible leak' };

function AlertList() {
  const { isStaff, community } = useAuth(), toast = useToast();
  const [page, setPage] = useState(1), [status, setStatus] = useState('open'), [type, setType] = useState(''), [busy, setBusy] = useState(false);
  const r = useFetch(() => api('/alerts', { query: { page, limit: 10, status, type } }), [page, status, type]);
  async function set(id, s) { try { await api(`/alerts/${id}`, { method: 'PATCH', body: { status: s } }); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  async function rerun() {
    setBusy(true);
    try { const o = await api('/alerts/run-checks', { method: 'POST' }); toast(`Checked ${o.metersChecked} meters: ${o.newAlerts} new alerts, ${o.reminders} new reminders`); r.reload(); window.dispatchEvent(new Event('sw-notifications-changed')); }
    catch (x) { toast(x.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <div className="row"><select aria-label="Status" style={{ width: 'auto' }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Any status</option><option value="open">Open</option><option value="acknowledged">Acknowledged</option><option value="resolved">Resolved</option></select>
        <select aria-label="Type" style={{ width: 'auto' }} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}><option value="">All types</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <span className="grow" />{isStaff && <button className="btn ghost" disabled={busy} onClick={rerun} title="Re-analyse the last 30 days and check reminders">{busy ? 'Checking…' : 'Run checks now'}</button>}</div>
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : r.data?.items.length ? <>{r.data.items.map((a) => (
        <div className="alert-item" key={a._id}>
          <Badge kind={a.severity}>{a.severity}</Badge>
          <div><strong>{a.title}</strong><div>{a.message}</div><div className="muted small">{TYPES[a.type]} · {a.building?.name} · {fmtDateTime(a.occurredAt, community.timezone)}{a.status !== 'open' && ` · ${a.status}`}</div></div>
          {isStaff && <div className="row">{a.status === 'open' && <button className="btn sm ghost" onClick={() => set(a._id, 'acknowledged')}>Acknowledge</button>}{a.status !== 'resolved' && <button className="btn sm ghost" onClick={() => set(a._id, 'resolved')}>Resolve</button>}{a.status !== 'open' && <button className="btn sm ghost" onClick={() => set(a._id, 'open')}>Reopen</button>}</div>}
        </div>))}<Pagination data={r.data} onPage={setPage} /></> : <Empty title={status === 'open' ? 'No open alerts' : 'No alerts match'}>Alerts appear when readings show a spike, night-time use, a possible leak, or a daily limit being exceeded.</Empty>}
    </section>
  );
}

function Reminders() {
  const r = useFetch(() => api('/notifications', { query: { kind: 'reminder', limit: 30 } }), []);
  return <section className="card"><h2>Reminders</h2><p className="muted">Overdue readings and target deadlines. They also appear in your notifications.</p>
    {r.loading ? <Spinner /> : r.data?.items.length ? <div className="stack" style={{ marginTop: 12 }}>{r.data.items.map((n) => <div key={n._id} className={`notif${n.readAt ? '' : ' unread'}`}><strong>{n.title}</strong><span>{n.message}</span><span className="muted small">{fmtDateTime(n.createdAt)}</span></div>)}</div> : <Empty title="No reminders">Set an expected reading frequency on a meter in Setup to get reminders when readings go quiet.</Empty>}</section>;
}

function Limits() {
  const { isAdmin } = useAuth(), toast = useToast(), tree = useTree();
  const r = useFetch(() => api('/alerts/thresholds'), []);
  const [f, setF] = useState({ utility: 'electricity', scope: 'community', building: '', meter: '', dailyLimit: '' });
  const meters = tree.buildings.flatMap((b) => [...b.meters, ...b.floors.flatMap((fl) => [...fl.meters, ...fl.units.flatMap((u) => u.meters)])]).filter((m) => m.type === f.utility);
  async function save(e) {
    e.preventDefault();
    try { await api('/alerts/thresholds', { method: 'PUT', body: { utility: f.utility, scope: f.scope, building: f.scope === 'building' ? f.building : undefined, meter: f.scope === 'meter' ? f.meter : undefined, dailyLimit: Number(f.dailyLimit) } }); toast('Limit saved'); setF({ ...f, dailyLimit: '' }); r.reload(); }
    catch (x) { toast(x.message, 'error'); }
  }
  async function del(id) { try { await api(`/alerts/thresholds/${id}`, { method: 'DELETE' }); r.reload(); } catch (x) { toast(x.message, 'error'); } }
  return (
    <section className="card stack"><h2>Daily usage limits</h2>
      <p className="muted">An alert is raised when one day’s usage for a meter goes over its limit. A meter limit overrides a building limit, which overrides the community-wide limit.</p>
      {r.loading ? <Spinner /> : r.data?.length ? <div className="table-wrap"><table><thead><tr><th>Applies to</th><th>Utility</th><th className="right">Daily limit</th>{isAdmin && <th><span className="sr-only">Actions</span></th>}</tr></thead><tbody>{r.data.map((t) => <tr key={t._id}><td>{t.scope === 'community' ? 'Whole community' : t.scope === 'building' ? t.building?.name : t.meter?.name}</td><td>{t.utility}</td><td className="right">{fmtNum(t.dailyLimit, 1)} {t.utility === 'water' ? 'L' : 'kWh'}</td>{isAdmin && <td className="right"><button className="btn sm danger" onClick={() => del(t._id)}>Remove</button></td>}</tr>)}</tbody></table></div> : <Empty title="No limits set">{isAdmin ? 'Add one below.' : 'An admin can set limits.'}</Empty>}
      {isAdmin && <form className="form cols" onSubmit={save}>
        <Field label="Utility"><select value={f.utility} onChange={(e) => setF({ ...f, utility: e.target.value, meter: '' })}><option value="electricity">Electricity (kWh)</option><option value="water">Water (L)</option></select></Field>
        <Field label="Applies to"><select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })}><option value="community">Whole community</option><option value="building">One building</option><option value="meter">One meter</option></select></Field>
        {f.scope === 'building' && <Field label="Building"><select required value={f.building} onChange={(e) => setF({ ...f, building: e.target.value })}><option value="">Choose…</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>}
        {f.scope === 'meter' && <Field label="Meter"><select required value={f.meter} onChange={(e) => setF({ ...f, meter: e.target.value })}><option value="">Choose…</option>{meters.map((m) => <option key={m._id} value={m._id}>{m.name}</option>)}</select></Field>}
        <Field label="Daily limit"><input type="number" required min="0.001" step="any" value={f.dailyLimit} onChange={(e) => setF({ ...f, dailyLimit: e.target.value })} /></Field>
        <button className="btn">Save limit</button></form>}
    </section>
  );
}

export default function Alerts() {
  const { isStaff } = useAuth();
  const [tab, setTab] = useState('alerts');
  return (<div className="stack"><Tabs value={tab} onChange={setTab} tabs={[['alerts', 'Alerts'], ['reminders', 'Reminders'], ...(isStaff ? [['limits', 'Limits']] : [])]} />
    {tab === 'alerts' && <><Notice>Alerts are found automatically whenever readings arrive. They are explanations to check, not proof of a fault.</Notice><AlertList /></>}{tab === 'reminders' && <Reminders />}{tab === 'limits' && <Limits />}</div>);
}
