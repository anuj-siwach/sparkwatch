import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useTheme } from '../lib/theme.jsx';
import { useFetch, useToast, useTree } from '../lib/hooks.jsx';
import { ZONES } from '../lib/zones.js';
import { Badge, ErrorBox, Field, Notice, Pagination, Spinner, Tabs } from '../components/ui.jsx';

function Profile() {
  const { user, updateUser } = useAuth(), { mode, setMode } = useTheme(), toast = useToast();
  const [name, setName] = useState(user.name), [pw, setPw] = useState({ current: '', next: '' }), [err, setErr] = useState(null);
  async function saveName(e) { e.preventDefault(); try { const r = await api('/auth/me', { method: 'PATCH', body: { name } }); updateUser(r.user); toast('Profile updated'); } catch (x) { toast(x.message, 'error'); } }
  async function changePw(e) { e.preventDefault(); setErr(null); try { await api('/auth/change-password', { method: 'POST', body: pw }); setPw({ current: '', next: '' }); toast('Password changed. Other devices were signed out.'); } catch (x) { setErr(x); } }
  return (
    <div className="grid g2">
      <section className="card stack"><h2>Profile</h2><form className="form" onSubmit={saveName}><Field label="Name"><input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field><p className="muted small">{user.email} · {user.role}</p><div><button className="btn">Save</button></div></form></section>
      <section className="card stack"><h2>Appearance</h2><fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="sr-only">Theme</legend><div className="stack">{[['system', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => <label key={v} className="check"><input type="radio" name="theme" checked={mode === v} onChange={() => setMode(v)} />{l}</label>)}</div></fieldset></section>
      <section className="card stack"><h2>Change password</h2><form className="form" onSubmit={changePw}>
        <Field label="Current password"><input type="password" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
        <Field label="New password" hint="At least 8 characters, with a letter and a number"><input type="password" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
        {err && <Notice kind="error">{err.message}</Notice>}<div><button className="btn">Change password</button></div></form></section>
    </div>
  );
}

function TariffEditor({ title, unit, value, onChange }) {
  const set = (i, k, v) => onChange({ ...value, slabs: value.slabs.map((s, j) => (j === i ? { ...s, [k]: v } : s)) });
  return (
    <fieldset className="card stack" style={{ margin: 0 }}><legend style={{ fontWeight: 650, padding: '0 6px' }}>{title}</legend>
      {value.slabs.map((s, i) => { const last = i === value.slabs.length - 1; return (
        <div className="row" key={i}><Field label={last ? 'Above' : `Slab ${i + 1} up to (${unit})`}><input type="number" min="0" step="any" disabled={last} required={!last} value={last ? value.slabs[i - 1]?.upTo ?? 0 : s.upTo ?? ''} onChange={(e) => set(i, 'upTo', e.target.value)} /></Field>
          <Field label="Rate per unit"><input type="number" min="0" step="any" required value={s.rate} onChange={(e) => set(i, 'rate', e.target.value)} /></Field>
          {value.slabs.length > 1 && <button type="button" className="btn sm ghost" aria-label={`Remove slab ${i + 1}`} onClick={() => { const slabs = value.slabs.filter((_, j) => j !== i); slabs[slabs.length - 1] = { ...slabs[slabs.length - 1], upTo: null }; onChange({ ...value, slabs }); }}>Remove</button>}</div>); })}
      <div className="row"><button type="button" className="btn sm ghost" disabled={value.slabs.length >= 8} onClick={() => { const slabs = [...value.slabs]; slabs[slabs.length - 1] = { ...slabs[slabs.length - 1], upTo: (Number(slabs[slabs.length - 2]?.upTo) || 0) + 100 }; onChange({ ...value, slabs: [...slabs, { upTo: null, rate: slabs[slabs.length - 1].rate }] }); }}>Add slab</button>
        <Field label="Fixed monthly charge per meter"><input type="number" min="0" step="any" value={value.fixedCharge} onChange={(e) => onChange({ ...value, fixedCharge: e.target.value })} /></Field></div>
    </fieldset>
  );
}

function Community() {
  const { community, reloadCommunity } = useAuth(), toast = useToast();
  const s = community.settings;
  const [f, setF] = useState({ name: community.name, timezone: community.timezone, currency: s.currency, carbonKgPerKwh: s.carbonKgPerKwh, nightStartHour: s.nightStartHour, nightEndHour: s.nightEndHour, nightRatio: s.nightRatio, leakMinPerHour: s.leakMinPerHour, spikeSigma: s.spikeSigma });
  const [el, setEl] = useState(s.tariffs.electricity), [wa, setWa] = useState(s.tariffs.water), [err, setErr] = useState(null);
  const clean = (t) => ({ fixedCharge: Number(t.fixedCharge) || 0, slabs: t.slabs.map((x, i, a) => ({ upTo: i === a.length - 1 ? null : Number(x.upTo), rate: Number(x.rate) })) });
  async function save(e) {
    e.preventDefault(); setErr(null);
    try { await api('/settings', { method: 'PUT', body: { ...f, carbonKgPerKwh: Number(f.carbonKgPerKwh), nightStartHour: Number(f.nightStartHour), nightEndHour: Number(f.nightEndHour), nightRatio: Number(f.nightRatio), leakMinPerHour: Number(f.leakMinPerHour), spikeSigma: Number(f.spikeSigma), electricityTariff: clean(el), waterTariff: clean(wa) } }); await reloadCommunity(); toast('Settings saved'); }
    catch (x) { setErr(x); }
  }
  async function rotate() { if (!confirm('Create a new join code? The old code stops working for new sign-ups.')) return; try { await api('/settings/rotate-join-code', { method: 'POST' }); await reloadCommunity(); toast('New join code created'); } catch (x) { toast(x.message, 'error'); } }
  const n = (k, extra = {}) => ({ type: 'number', value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }), step: 'any', ...extra });
  return (
    <form className="stack" onSubmit={save}>
      <section className="card stack"><h2>Community</h2><div className="form cols">
        <Field label="Name"><input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Time zone" hint="Daily and monthly totals follow this"><input required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} list="tzs" /></Field>
        <Field label="Currency (3 letters)"><input required maxLength={3} minLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="Grid emission factor (kg CO₂ per kWh)"><input {...n('carbonKgPerKwh', { min: 0, required: true })} /></Field></div>
        <datalist id="tzs">{ZONES.map((z) => <option key={z} value={z} />)}</datalist>
        <div className="row"><span>Join code for new residents: <code>{community.joinCode}</code></span><button type="button" className="btn sm ghost" onClick={rotate}>Create a new code</button></div></section>
      <section className="card stack"><h2>Tariffs</h2><p className="muted">Slab pricing applied to each meter’s usage every calendar month, used for bill estimates and savings.</p><div className="grid g2"><TariffEditor title="Electricity" unit="kWh" value={el} onChange={setEl} /><TariffEditor title="Water" unit="L" value={wa} onChange={setWa} /></div></section>
      <section className="card stack"><h2>Detection sensitivity</h2><div className="form cols">
        <Field label="Night starts (hour, 0-23)"><input {...n('nightStartHour', { min: 0, max: 23, step: 1, required: true })} /></Field>
        <Field label="Night ends (hour, 1-24)"><input {...n('nightEndHour', { min: 1, max: 24, step: 1, required: true })} /></Field>
        <Field label="Night-use ratio" hint="Flag when night use reaches this share of daytime use"><input {...n('nightRatio', { min: 0.1, max: 5, required: true })} /></Field>
        <Field label="Leak flow floor (litres/hour)" hint="Overnight flow must exceed this"><input {...n('leakMinPerHour', { min: 0, required: true })} /></Field>
        <Field label="Spike sensitivity" hint="Higher means fewer spike alerts"><input {...n('spikeSigma', { min: 2, max: 20, required: true })} /></Field></div>
        <p className="muted small">Changes apply to readings analysed from now on. Existing alerts are kept.</p></section>
      {err && <Notice kind="error">{err.message}</Notice>}<div><button className="btn">Save community settings</button></div>
    </form>
  );
}

function Users() {
  const toast = useToast(), tree = useTree(), [page, setPage] = useState(1);
  const r = useFetch(() => api('/users', { query: { page, limit: 25 } }), [page]);
  async function patch(u, body) { try { await api(`/users/${u._id}`, { method: 'PATCH', body }); toast('Updated'); r.reload(); } catch (x) { toast(x.message, 'error'); r.reload(); } }
  return (
    <section className="card"><h2>People</h2><p className="muted">Residents see only their own unit. Managers see everything unless limited to specific buildings.</p>
      <ErrorBox error={r.error} retry={r.reload} />
      {r.loading && !r.data ? <Spinner /> : <><div className="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Unit</th><th>Manager scope</th><th>Status</th></tr></thead><tbody>{r.data?.items.map((u) => (
        <tr key={u._id}><td><strong>{u.name}</strong><div className="muted small">{u.email}</div></td>
          <td><select aria-label={`Role for ${u.name}`} value={u.role} onChange={(e) => patch(u, { role: e.target.value })}>{['resident', 'manager', 'admin'].map((x) => <option key={x}>{x}</option>)}</select></td>
          <td><select aria-label={`Unit for ${u.name}`} value={u.unit?._id || ''} onChange={(e) => patch(u, { unit: e.target.value || null })}><option value="">None</option>{tree.units.map((x) => <option key={x._id} value={x._id}>{x.buildingName} · {x.name}</option>)}</select></td>
          <td>{u.role === 'manager' ? <select aria-label={`Building scope for ${u.name}`} value={u.buildings?.[0] || ''} onChange={(e) => patch(u, { buildings: e.target.value ? [e.target.value] : [] })}><option value="">All buildings</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name} only</option>)}</select> : <span className="muted">n/a</span>}</td>
          <td><button className="btn sm ghost" onClick={() => patch(u, { active: !u.active })}>{u.active ? 'Active: deactivate' : 'Inactive: reactivate'}</button> {!u.active && <Badge kind="warn">inactive</Badge>}</td></tr>))}</tbody></table></div><Pagination data={r.data} onPage={setPage} /></>}
    </section>
  );
}

export default function Settings() {
  const { isAdmin } = useAuth();
  const [tab, setTab] = useState('me');
  return <div className="stack"><Tabs value={tab} onChange={setTab} tabs={[['me', 'My account'], ...(isAdmin ? [['community', 'Community'], ['users', 'People']] : [])]} />{tab === 'me' && <Profile />}{tab === 'community' && <Community />}{tab === 'users' && <Users />}</div>;
}
