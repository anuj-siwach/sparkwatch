import { useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useToast, useTree } from '../lib/hooks.jsx';
import { Badge, Empty, ErrorBox, Field, Icon, Modal, Notice, Spinner } from '../components/ui.jsx';

function MeterRow({ m, admin, onChange }) {
  const toast = useToast(), [key, setKey] = useState(null);
  async function act(fn, msg) { try { const r = await fn(); if (msg) toast(msg); return r; } catch (x) { toast(x.message, 'error'); } finally { onChange(); } }
  const rotate = async () => { if (!confirm('Rotate the device key? The old key stops working immediately.')) return; const r = await act(() => api(`/structure/meters/${m._id}/rotate-key`, { method: 'POST' })); if (r) setKey(r.ingestKey); };
  const remove = () => confirm(`Remove ${m.name}? Meters with readings are archived instead of deleted.`) && act(() => api(`/structure/meters/${m._id}`, { method: 'DELETE' }), 'Meter removed');
  return (
    <li><span className="row"><Icon name={m.type === 'electricity' ? 'bolt' : 'drop'} size={15} /><span>{m.name}</span><code className="muted">{m.serial}</code>
      {!m.countInTotals && <Badge title="Not added into totals, to avoid double counting its sub-meters">aggregate</Badge>}{!m.active && <Badge kind="warn">archived</Badge>}{m.readingFrequencyHours && <Badge>reading every {m.readingFrequencyHours}h</Badge>}
      {admin && <><button className="btn sm ghost" onClick={rotate}>New device key</button><button className="btn sm danger" onClick={remove}>Remove</button></>}</span>
      {key && <Modal title="Device key" onClose={() => setKey(null)}><Notice kind="warn">Copy this key now. It is shown only once and cannot be recovered; rotate it if lost.</Notice><pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{key}</pre>
        <button className="btn" onClick={() => navigator.clipboard?.writeText(key).then(() => toast('Copied'), () => toast('Copy failed: select the text manually', 'error'))}>Copy key</button></Modal>}
    </li>
  );
}

export default function Setup() {
  const { isAdmin } = useAuth(), toast = useToast(), tree = useTree();
  const [bName, setBName] = useState(''), [fl, setFl] = useState({ building: '', level: '' }), [un, setUn] = useState({ floor: '', name: '' });
  const [m, setM] = useState({ name: '', type: 'electricity', building: '', floor: '', unit: '', serial: '', countInTotals: true, freq: '' });
  const [newKey, setNewKey] = useState(null);
  const floors = tree.buildings.flatMap((b) => b.floors.map((f) => ({ ...f, bName: b.name })));
  const mFloors = floors.filter((f) => String(f.building) === m.building), mUnits = mFloors.filter((f) => !m.floor || f._id === m.floor).flatMap((f) => f.units);
  async function submit(e, fn, reset, msg) { e.preventDefault(); try { await fn(); toast(msg); reset(); tree.reload(); } catch (x) { toast(x.message, 'error'); } }
  async function addMeter(e) {
    e.preventDefault();
    try { const r = await api('/structure/meters', { method: 'POST', body: { name: m.name, type: m.type, building: m.building, floor: m.floor || null, unit: m.unit || null, serial: m.serial || undefined, countInTotals: m.countInTotals, readingFrequencyHours: m.freq ? Number(m.freq) : null } });
      setNewKey(r.ingestKey); setM({ ...m, name: '', serial: '' }); tree.reload(); } catch (x) { toast(x.message, 'error'); }
  }
  async function del(path, what) { if (!confirm(`Delete this ${what}?`)) return; try { await api(path, { method: 'DELETE' }); tree.reload(); } catch (x) { toast(x.message, 'error'); } }
  if (tree.loading && !tree.data) return <Spinner />;
  return (
    <div className="stack">
      {!isAdmin && <Notice>You can view the community structure. Only admins can change it.</Notice>}
      <ErrorBox error={tree.error} retry={tree.reload} />
      <section className="card"><h2>Buildings, floors, units and meters</h2>
        {tree.buildings.length ? <div className="tree" style={{ marginTop: 12 }}><ul>{tree.buildings.map((b) => <li key={b._id}><strong>{b.name}</strong>{!b.active && <> <Badge kind="warn">inactive</Badge></>} {isAdmin && <button className="btn sm danger" onClick={() => del(`/structure/buildings/${b._id}`, 'building')}>Delete</button>}
          <ul>{b.meters.map((x) => <MeterRow key={x._id} m={x} admin={isAdmin} onChange={tree.reload} />)}{b.floors.map((f) => <li key={f._id}>{f.label || `Floor ${f.level}`} {isAdmin && <button className="btn sm danger" onClick={() => del(`/structure/floors/${f._id}`, 'floor')}>Delete</button>}
            <ul>{f.meters.map((x) => <MeterRow key={x._id} m={x} admin={isAdmin} onChange={tree.reload} />)}{f.units.map((u) => <li key={u._id}>Unit {u.name} {isAdmin && <button className="btn sm danger" onClick={() => del(`/structure/units/${u._id}`, 'unit')}>Delete</button>}
              <ul>{u.meters.map((x) => <MeterRow key={x._id} m={x} admin={isAdmin} onChange={tree.reload} />)}</ul></li>)}</ul></li>)}</ul></li>)}</ul></div>
          : <Empty title="Nothing set up yet">{isAdmin ? 'Start by adding a building below.' : 'An admin has not added any buildings yet.'}</Empty>}</section>
      {isAdmin && <div className="grid g2">
        <section className="card"><h2>Add a building</h2><form className="form" onSubmit={(e) => submit(e, () => api('/structure/buildings', { method: 'POST', body: { name: bName } }), () => setBName(''), 'Building added')}>
          <Field label="Name" hint="A wing, block or hostel"><input required value={bName} onChange={(e) => setBName(e.target.value)} /></Field><div><button className="btn">Add building</button></div></form></section>
        <section className="card"><h2>Add a floor</h2><form className="form" onSubmit={(e) => submit(e, () => api('/structure/floors', { method: 'POST', body: { building: fl.building, level: Number(fl.level) } }), () => setFl({ ...fl, level: '' }), 'Floor added')}>
          <Field label="Building"><select required value={fl.building} onChange={(e) => setFl({ ...fl, building: e.target.value })}><option value="">Choose…</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>
          <Field label="Floor number" hint="0 is ground, negatives are basements"><input type="number" required step="1" min="-5" value={fl.level} onChange={(e) => setFl({ ...fl, level: e.target.value })} /></Field><div><button className="btn">Add floor</button></div></form></section>
        <section className="card"><h2>Add a unit</h2><form className="form" onSubmit={(e) => submit(e, () => api('/structure/units', { method: 'POST', body: un }), () => setUn({ ...un, name: '' }), 'Unit added')}>
          <Field label="Floor"><select required value={un.floor} onChange={(e) => setUn({ ...un, floor: e.target.value })}><option value="">Choose…</option>{floors.map((f) => <option key={f._id} value={f._id}>{f.bName} · {f.label || `Floor ${f.level}`}</option>)}</select></Field>
          <Field label="Unit name" hint="Room or flat number"><input required value={un.name} onChange={(e) => setUn({ ...un, name: e.target.value })} /></Field><div><button className="btn">Add unit</button></div></form></section>
        <section className="card"><h2>Add a meter</h2><form className="form" onSubmit={addMeter}>
          <div className="form cols"><Field label="Name"><input required value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></Field>
            <Field label="Type"><select value={m.type} onChange={(e) => setM({ ...m, type: e.target.value })}><option value="electricity">Electricity (kWh)</option><option value="water">Water (litres)</option></select></Field></div>
          <Field label="Building"><select required value={m.building} onChange={(e) => setM({ ...m, building: e.target.value, floor: '', unit: '' })}><option value="">Choose…</option>{tree.buildings.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></Field>
          <div className="form cols"><Field label="Floor (optional)"><select value={m.floor} onChange={(e) => setM({ ...m, floor: e.target.value, unit: '' })}><option value="">Building level</option>{mFloors.map((f) => <option key={f._id} value={f._id}>{f.label || `Floor ${f.level}`}</option>)}</select></Field>
            <Field label="Unit (optional)"><select value={m.unit} onChange={(e) => setM({ ...m, unit: e.target.value })}><option value="">Floor / building level</option>{mUnits.map((u) => <option key={u._id} value={u._id}>{u.name}</option>)}</select></Field></div>
          <div className="form cols"><Field label="Serial (optional)" hint="Used in CSV files. Generated if blank."><input value={m.serial} onChange={(e) => setM({ ...m, serial: e.target.value })} pattern="[\w.\-]+" /></Field>
            <Field label="Expect a reading every (hours)" hint="Optional: sends reminders when overdue"><input type="number" min="1" max="8784" value={m.freq} onChange={(e) => setM({ ...m, freq: e.target.value })} /></Field></div>
          <label className="check"><input type="checkbox" checked={m.countInTotals} onChange={(e) => setM({ ...m, countInTotals: e.target.checked })} />Count in totals (untick for a main meter that already includes its sub-meters)</label>
          <div><button className="btn">Add meter</button></div></form></section>
      </div>}
      {newKey && <Modal title="Meter created" onClose={() => setNewKey(null)}><p>Device key for pushing readings from hardware. It is shown only once.</p><pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{newKey}</pre>
        <button className="btn" onClick={() => navigator.clipboard?.writeText(newKey).then(() => toast('Copied'), () => toast('Copy failed: select the text manually', 'error'))}>Copy key</button></Modal>}
    </div>
  );
}
