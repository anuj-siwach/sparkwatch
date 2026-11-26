import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, stop, request, bearer, fixture, PW } from './helpers.js';
import { Reading } from '../src/models/readings.js';
import { zonedToUtc } from '../src/services/time.js';
import { slabCost } from '../src/services/analytics.js';

const TZ = 'Asia/Kolkata';
let app, f;
const ist = (y, m, d, h = 0) => zonedToUtc(y, m, d, h, 0, 0, TZ);
const get = (t, url) => request(app).get(url).set(bearer(t));

async function fill(meter, from, days, value, source = 'iot') {
  const docs = [];
  for (let d = 0; d < days; d++) for (let h = 0; h < 24; h++) docs.push({ community: meter.community, meter: meter._id, building: meter.building, ts: ist(from[0], from[1], from[2] + d, h), value, unit: meter.unitOfMeasure, source });
  await Reading.insertMany(docs);
}

before(async () => {
  app = await boot(); f = await fixture(app);
  await fill(f.elec, [2025, 12, 1], 31, 1);   // Dec 2025: 744
  await fill(f.elec, [2026, 1, 1], 31, 1);    // Jan 2026: 744
  await fill(f.elec, [2026, 2, 1], 28, 2);    // Feb 2026: 1344
  await Reading.create({ community: f.elec.community, meter: f.elec._id, building: f.elec.building, ts: ist(2026, 3, 5, 10), value: 5, unit: 'kWh', source: 'simulated' });
  await Reading.create({ community: f.elec.community, meter: f.elec2._id, building: f.elec.building, ts: ist(2026, 1, 1, 10), value: 100, unit: 'kWh', source: 'iot' }); // other unit
});
after(stop);
const q = (o) => new URLSearchParams(o).toString();

test('daily: 31 buckets, bucketed by community timezone (IST midnight)', async () => {
  const r = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'daily', unit: f.unit1._id, from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() })}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.series.length, 31);
  assert.equal(r.body.series[0].start, '2025-12-31T18:30:00.000Z');
  assert.ok(r.body.series.every((b) => b.total === 24 && b.readings === 24));
  assert.equal(r.body.summary.total, 744); assert.equal(r.body.summary.average, 24);
});

test('weekly buckets start on Monday and only count in-range data', async () => {
  const r = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'weekly', unit: f.unit1._id, from: ist(2026, 1, 1).toISOString(), to: ist(2026, 1, 15).toISOString() })}`);
  assert.equal(r.body.series[0].start, '2025-12-28T18:30:00.000Z'); // Mon 29 Dec 2025 00:00 IST
  assert.equal(r.body.series[0].total, 4 * 24); // Thu 1 Jan .. Sun 4 Jan
  assert.equal(r.body.series[1].total, 7 * 24);
});

test('monthly and yearly totals', async () => {
  const m = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'monthly', unit: f.unit1._id, from: ist(2025, 12, 1).toISOString(), to: ist(2026, 3, 1).toISOString() })}`);
  assert.deepEqual(m.body.series.map((b) => b.total), [744, 744, 1344]);
  const y = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'yearly', unit: f.unit1._id, from: ist(2025, 1, 1).toISOString(), to: ist(2027, 1, 1).toISOString() })}`);
  assert.deepEqual(y.body.series.map((b) => b.total), [744, 744 + 1344 + 5]); // 2026 includes the simulated 5 kWh
});

test('hourly drill-down and default ranges', async () => {
  const h = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'hourly', unit: f.unit1._id, from: ist(2026, 1, 1).toISOString(), to: ist(2026, 1, 1, 6).toISOString() })}`);
  assert.equal(h.body.series.length, 6);
  for (const p of ['hourly', 'daily', 'weekly', 'monthly', 'yearly']) {
    const d = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'water', period: p })}`);
    assert.equal(d.status, 200); assert.ok(d.body.from && d.body.to); assert.deepEqual(d.body.series, []); // no water data: empty, not an error
  }
});

test('invalid ranges and oversized bucket counts are rejected', async () => {
  const bad = (o) => get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', ...o })}`);
  assert.equal((await bad({ period: 'daily', from: ist(2026, 2, 1).toISOString(), to: ist(2026, 1, 1).toISOString() })).status, 400);
  assert.equal((await bad({ period: 'hourly', from: ist(2025, 1, 1).toISOString(), to: ist(2026, 1, 1).toISOString() })).status, 400);
  assert.equal((await bad({ period: 'fortnightly' })).status, 400);
  assert.equal((await bad({ period: 'daily', from: 'yesterday' })).status, 400);
  assert.equal((await get(f.admin.token, '/api/analytics/usage?period=daily')).status, 400); // utility required
});

test('slab tariff cost per meter per month', async () => {
  assert.equal(slabCost({ fixedCharge: 50, slabs: [{ upTo: 100, rate: 3 }, { upTo: 300, rate: 5.5 }, { upTo: null, rate: 8 }] }, 744), 300 + 1100 + 444 * 8 + 50);
  assert.equal(slabCost({ fixedCharge: 50, slabs: [{ upTo: null, rate: 2 }] }, 0), 0);
  const r = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'monthly', unit: f.unit1._id, from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() })}`);
  assert.equal(r.body.summary.cost, 5002); assert.equal(r.body.currency, 'INR');
  const upd = await f.A('put', '/api/settings', { electricityTariff: { fixedCharge: 0, slabs: [{ upTo: null, rate: 2 }] } });
  assert.equal(upd.status, 200);
  const again = await get(f.admin.token, `/api/analytics/usage?${q({ utility: 'electricity', period: 'monthly', unit: f.unit1._id, from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() })}`);
  assert.equal(again.body.summary.cost, 1488);
  assert.equal((await f.A('put', '/api/settings', { electricityTariff: { slabs: [{ upTo: 50, rate: 1 }] } })).status, 400); // last slab must be unlimited
  await f.A('put', '/api/settings', { electricityTariff: { fixedCharge: 50, slabs: [{ upTo: 100, rate: 3 }, { upTo: 300, rate: 5.5 }, { upTo: null, rate: 8 }] } });
});

test('source filter keeps real and simulated readings separate and labelled', async () => {
  const base = { utility: 'electricity', period: 'daily', unit: f.unit1._id, from: ist(2026, 3, 1).toISOString(), to: ist(2026, 4, 1).toISOString() };
  const all = (await get(f.admin.token, `/api/analytics/usage?${q(base)}`)).body.summary;
  const real = (await get(f.admin.token, `/api/analytics/usage?${q({ ...base, source: 'real' })}`)).body.summary;
  const sim = (await get(f.admin.token, `/api/analytics/usage?${q({ ...base, source: 'simulated' })}`)).body.summary;
  assert.deepEqual([all.total, all.simulatedReadings, all.realReadings], [5, 1, 0]);
  assert.deepEqual([real.total, real.readings], [0, 0]);
  assert.deepEqual([sim.total, sim.simulatedReadings], [5, 1]);
});

test('role scoping: residents see only their unit; admin sees everything', async () => {
  const range = { utility: 'electricity', period: 'monthly', from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() };
  assert.equal((await get(f.admin.token, `/api/analytics/usage?${q(range)}`)).body.summary.total, 844); // 744 + 100
  assert.equal((await get(f.resident.token, `/api/analytics/usage?${q(range)}`)).body.summary.total, 744);
  assert.equal((await get(f.resident.token, `/api/analytics/usage?${q({ ...range, meter: f.elec2._id })}`)).body.summary.total, 0); // cannot ask for another unit's meter
  const noUnit = await request(app).post('/api/auth/register').send({ name: 'No Unit', email: 'nu@test.dev', password: PW, joinCode: f.settings.joinCode });
  const e = await get(noUnit.body.accessToken, `/api/analytics/usage?${q(range)}`);
  assert.equal(e.status, 200); assert.equal(e.body.summary.total, 0);
});

test('aggregate meters are excluded from totals unless selected explicitly', async () => {
  const main = (await f.A('post', '/api/structure/meters', { name: 'Wing A main', type: 'electricity', building: f.building._id, countInTotals: false })).body.meter;
  await Reading.create({ community: main.community, meter: main._id, building: main.building, ts: ist(2026, 1, 1, 12), value: 1000, unit: 'kWh', source: 'iot' });
  const range = { utility: 'electricity', period: 'monthly', from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() };
  assert.equal((await get(f.admin.token, `/api/analytics/usage?${q(range)}`)).body.summary.total, 844);
  assert.equal((await get(f.admin.token, `/api/analytics/usage?${q({ ...range, meter: main._id })}`)).body.summary.total, 1000);
});

test('compare: savings, cost and carbon versus the previous period', async () => {
  const r = await get(f.admin.token, `/api/analytics/compare?${q({ utility: 'electricity', unit: f.unit1._id, from: ist(2026, 2, 1).toISOString(), to: ist(2026, 3, 1).toISOString() })}`);
  assert.equal(r.body.current.total, 1344); assert.equal(r.body.previous.total, 672); // equal-length window: 28 days before 1 Feb
  assert.equal(r.body.saved, -672); assert.equal(r.body.savedPercent, -100);
  assert.equal(r.body.carbonSavedKg, -551.04); assert.ok(r.body.costSaved < 0);
  const w = await get(f.admin.token, `/api/analytics/compare?${q({ utility: 'water', from: ist(2026, 2, 1).toISOString(), to: ist(2026, 3, 1).toISOString() })}`);
  assert.equal(w.body.savedPercent, null); assert.equal(w.body.carbonSavedKg, null); // no previous data: no fake percentage
});

test('breakdown by unit/building and dashboard overview', async () => {
  const range = { utility: 'electricity', from: ist(2026, 1, 1).toISOString(), to: ist(2026, 2, 1).toISOString() };
  const u = await get(f.admin.token, `/api/analytics/breakdown?${q({ ...range, groupBy: 'unit' })}`);
  assert.deepEqual(u.body.items.map((i) => [i.name, i.total]), [['Wing A · 101', 744], ['Wing A · 102', 100]]);
  assert.equal(u.body.items[0].share, 88.2);
  const b = await get(f.admin.token, `/api/analytics/breakdown?${q({ ...range, groupBy: 'building' })}`);
  assert.equal(b.body.total, 844);
  const o = await get(f.resident.token, '/api/analytics/overview');
  assert.equal(o.status, 200); assert.ok('electricity' in o.body && 'water' in o.body && o.body.meterCount === 2);
});
