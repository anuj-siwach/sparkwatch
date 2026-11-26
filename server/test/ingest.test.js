import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, stop, request, bearer, fixture } from './helpers.js';
import { Reading, ImportBatch } from '../src/models/readings.js';

let app, f;
before(async () => { app = await boot(); f = await fixture(app); });
after(stop);
const as = (t) => (m, url) => request(app)[m](url).set(bearer(t));
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();

test('manual: valid reading is persisted with source, unit and meter', async () => {
  const ts = hoursAgo(5);
  const r = await as(f.resident.token)('post', '/api/readings').send({ meter: f.elec._id, timestamp: ts, value: 0.75 });
  assert.equal(r.status, 201);
  const doc = await Reading.findOne({ meter: f.elec._id });
  assert.equal(doc.source, 'manual'); assert.equal(doc.unit, 'kWh'); assert.equal(doc.value, 0.75);
  assert.equal(String(doc.createdBy), f.resident.id);
});

test('manual: duplicates, negatives, NaN, future and malformed timestamps are rejected', async () => {
  const post = (b) => as(f.admin.token)('post', '/api/readings').send({ meter: f.elec._id, ...b });
  const ts = hoursAgo(5);
  assert.equal((await post({ timestamp: ts, value: 9 })).status, 409);
  assert.equal((await post({ timestamp: hoursAgo(6), value: -1 })).status, 400);
  assert.equal((await post({ timestamp: hoursAgo(6), value: 'abc' })).status, 400);
  assert.equal((await post({ timestamp: hoursAgo(6), value: 99999 })).status, 400);
  assert.equal((await post({ timestamp: new Date(Date.now() + 864e5).toISOString(), value: 1 })).status, 400);
  assert.equal((await post({ timestamp: '25/11/2026 10:00', value: 1 })).status, 400);
  assert.equal(await Reading.countDocuments({ meter: f.elec._id }), 1); // original untouched
  assert.equal((await Reading.findOne({ meter: f.elec._id })).value, 0.75);
});

test('manual: naive timestamps are read in the community timezone (IST)', async () => {
  await as(f.admin.token)('post', '/api/readings').send({ meter: f.water._id, timestamp: '2026-11-20T10:00', value: 12 });
  const d = await Reading.findOne({ meter: f.water._id });
  assert.equal(d.ts.toISOString(), '2026-11-20T04:30:00.000Z');
});

test('csv: imports valid rows, reports invalid/duplicate/unknown rows, tracks batch', async () => {
  const csv = [
    'meter,timestamp,value',
    `${f.elec2.serial},2026-11-10T08:00,0.4`,
    `${f.elec2.serial},2026-11-10T09:00,0.5`,
    `${f.elec2.serial},2026-11-10T09:00,0.9`,      // duplicate in same file
    `${f.elec2.serial},2026-11-10T10:00,-3`,         // invalid
    `${f.elec2.serial},not-a-date,1`,                // invalid
    'NOPE-1,2026-11-10T10:00,1',                     // unknown meter
    `${f.elec2.serial.toLowerCase()},2026-11-10T11:00,0.6`, // case-insensitive serial
  ].join('\n');
  const r = await as(f.manager.token)('post', '/api/readings/import').attach('file', Buffer.from(csv), 'r.csv');
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.batch.counts, { received: 7, inserted: 3, duplicates: 1, invalid: 3 });
  assert.equal(r.body.batch.rowErrors.length, 3);
  assert.equal(r.body.batch.rowErrors[0].row, 5);
  const docs = await Reading.find({ meter: f.elec2._id, source: 'csv' });
  assert.equal(docs.length, 3); assert.ok(docs.every((d) => String(d.batch) === r.body.batch._id));
  assert.equal(docs.find((d) => d.ts.toISOString() === '2026-11-10T03:30:00.000Z').value, 0.5); // first of the duplicate rows is kept, not overwritten
  // re-import is idempotent
  const again = await as(f.manager.token)('post', '/api/readings/import').attach('file', Buffer.from(csv), 'r.csv');
  assert.equal(again.body.batch.counts.inserted, 0);
  assert.equal(await Reading.countDocuments({ meter: f.elec2._id }), 3);
});

test('csv: bad files and permissions', async () => {
  const up = (t, buf, name = 'x.csv') => as(t)('post', '/api/readings/import').attach('file', Buffer.from(buf), name);
  assert.equal((await up(f.resident.token, 'meter,timestamp,value\n')).status, 403);
  assert.equal((await as(f.manager.token)('post', '/api/readings/import')).status, 400);
  assert.equal((await up(f.manager.token, 'meter,timestamp,value\n')).status, 400);          // no rows
  assert.equal((await up(f.manager.token, 'a,b\n1,2\n')).status, 400);                       // wrong columns
  assert.equal((await up(f.manager.token, 'meter,timestamp,value\nx,y\n')).status, 400);     // ragged
  assert.equal((await up(f.manager.token, 'a', 'x.exe')).status, 400);
  // meter default column variant
  const r = await as(f.manager.token)('post', '/api/readings/import').field('meter', f.water._id).attach('file', Buffer.from('timestamp,value\n2026-11-11T10:00,15\n'), 'w.csv');
  assert.equal(r.status, 201); assert.equal(r.body.batch.counts.inserted, 1);
  const tpl = await as(f.resident.token)('get', '/api/readings/template.csv');
  assert.match(tpl.text, /meter,timestamp,value/);
});

test('iot: device key ingests batches, rejects bad keys, supports rotation', async () => {
  const iot = (key, body) => request(app).post('/api/ingest/iot').set('X-Meter-Key', key).send(body);
  assert.equal((await iot('', { timestamp: hoursAgo(2), value: 1 })).status, 401);
  assert.equal((await iot(`${f.elec._id}.deadbeef`, { timestamp: hoursAgo(2), value: 1 })).status, 401);
  assert.equal((await iot(`${f.elec2._id}.${f.elecKey.split('.')[1]}`, { timestamp: hoursAgo(2), value: 1 })).status, 401); // key of another meter
  const ok = await iot(f.elecKey, { readings: [{ timestamp: hoursAgo(2), value: 0.3 }, { timestamp: hoursAgo(3), value: 0.4 }, { timestamp: hoursAgo(3), value: 0.4 }, { timestamp: 'bad', value: 1 }, { timestamp: hoursAgo(1), value: -2 }] });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.received, ok.body.inserted, ok.body.duplicates, ok.body.invalid], [5, 2, 1, 2]);
  assert.equal(await Reading.countDocuments({ meter: f.elec._id, source: 'iot' }), 2);
  assert.equal((await iot(f.elecKey, { readings: [] })).status, 400);
  assert.equal((await iot(f.elecKey, { readings: Array(501).fill({ timestamp: hoursAgo(1), value: 1 }) })).status, 413);
  // rotation invalidates the old key
  const rot = await as(f.admin.token)('post', `/api/structure/meters/${f.elec._id}/rotate-key`);
  assert.equal((await iot(f.elecKey, { timestamp: hoursAgo(4), value: 1 })).status, 401);
  assert.equal((await iot(rot.body.ingestKey, { timestamp: hoursAgo(4), value: 1 })).status, 200);
  assert.equal((await as(f.manager.token)('post', `/api/structure/meters/${f.elec._id}/rotate-key`)).status, 403);
  // key hash is never exposed by the API
  const m = await as(f.admin.token)('get', '/api/structure/meters');
  assert.equal(JSON.stringify(m.body).includes('ingestKeyHash'), false);
});

test('simulator: stores readings as "simulated", is idempotent and bounded', async () => {
  const run = (b) => as(f.manager.token)('post', '/api/simulator/run').send(b);
  const to = new Date(), from = new Date(to.getTime() - 48 * 3600e3);
  const r = await run({ meterIds: [f.water._id], from, to, intervalMinutes: 60, seed: 7 });
  assert.equal(r.status, 201);
  const sim = await Reading.find({ meter: f.water._id, source: 'simulated' });
  assert.ok(sim.length >= 47 && sim.length <= 49, `got ${sim.length}`);
  assert.ok(sim.every((d) => d.value >= 0 && d.unit === 'L'));
  const again = await run({ meterIds: [f.water._id], from, to, intervalMinutes: 60, seed: 7 });
  assert.equal(again.body.batch.counts.inserted, 0);
  const real = await Reading.countDocuments({ meter: f.water._id, source: { $ne: 'simulated' } });
  assert.equal(real, 2); // real readings (manual 2026-11-20 and csv 2026-11-11) were never touched
  const batch = await ImportBatch.findById(r.body.batch._id);
  assert.equal(batch.source, 'simulated');
  assert.equal((await run({ from: new Date(Date.now() - 400 * 864e5), to })).status, 400);
  assert.equal((await run({ intervalMinutes: 7 })).status, 400);
  assert.equal((await run({ from: to, to: from })).status, 400);
});

test('reading list: scoped, filterable and paginated', async () => {
  const mine = await as(f.resident.token)('get', '/api/readings?limit=5&source=iot');
  assert.equal(mine.status, 200); assert.ok(mine.body.items.every((x) => x.source === 'iot'));
  const csv = await as(f.resident.token)('get', '/api/readings?source=csv'); // csv readings were on another unit's meter or water (own) - only own visible
  assert.ok(csv.body.items.every((x) => ['Room 101 water', 'Room 101 power'].includes(x.meter.name)));
  assert.equal((await as(f.resident.token)('get', `/api/readings?meter=${f.elec2._id}`)).body.total, 0);
  const pg = await as(f.admin.token)('get', '/api/readings?limit=2&page=2');
  assert.equal(pg.body.items.length, 2); assert.ok(pg.body.pages > 1);
  assert.equal((await as(f.admin.token)('get', '/api/readings?limit=500')).status, 400);
});
