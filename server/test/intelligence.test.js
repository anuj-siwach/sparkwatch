import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { boot, stop, request, bearer, fixture } from './helpers.js';
import { Reading } from '../src/models/readings.js';
import { Alert, Notification } from '../src/models/ops.js';
import { Meter } from '../src/models/structure.js';
import { zonedToUtc, localParts, addLocalDays } from '../src/services/time.js';

const TZ = 'Asia/Kolkata';
let app, f, wingB, elecB;
const get = (t, url) => request(app).get(url).set(bearer(t));
const post = (t, url, b) => request(app).post(url).set(bearer(t)).send(b);
const day = (n) => addLocalDays(new Date(), n, TZ);                       // local midnight n days from today
const at = (n, h) => { const p = localParts(day(n), TZ); return zonedToUtc(p.year, p.month, p.day, h, 0, 0, TZ); };
const dkey = (n) => { const p = localParts(day(n), TZ); return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; };

/** hourly profile function -> readings for days [from..to] (relative to today) */
async function series(meter, fromDay, toDay, fn) {
  const docs = [];
  for (let n = fromDay; n <= toDay; n++) for (let h = 0; h < 24; h++) docs.push({ community: meter.community, meter: meter._id, building: meter.building, ts: at(n, h), value: fn(n, h), unit: meter.unitOfMeasure, source: 'iot' });
  await Reading.insertMany(docs);
}
const elecProfile = (n, h) => {
  if (n === -3 && h === 14) return 6;                       // spike
  if (n === -5 && h < 5) return 0.9;                        // lights left on all night
  return h >= 8 && h < 20 ? 1 : h < 5 ? 0.1 : 0.4;
};
const waterProfile = (n, h) => (h < 5 ? (n >= -4 && n <= -2 ? 8 : 0) : 10); // leak on days -4..-2

before(async () => {
  app = await boot(); f = await fixture(app);
  await series(f.elec, -20, -1, elecProfile);
  await series(f.water, -20, -1, waterProfile);
  await f.A('put', '/api/alerts/thresholds', { utility: 'electricity', scope: 'community', dailyLimit: 19.8 });
});
after(stop);

test('thresholds are admin-only, validated and upserted', async () => {
  assert.equal((await request(app).put('/api/alerts/thresholds').set(bearer(f.manager.token)).send({ utility: 'water', scope: 'community', dailyLimit: 5 })).status, 403);
  assert.equal((await f.A('put', '/api/alerts/thresholds', { utility: 'water', scope: 'meter', dailyLimit: 5 })).status, 400);                 // meter required
  assert.equal((await f.A('put', '/api/alerts/thresholds', { utility: 'water', scope: 'meter', meter: f.elec._id, dailyLimit: 5 })).status, 400); // wrong utility
  assert.equal((await f.A('put', '/api/alerts/thresholds', { utility: 'electricity', scope: 'community', dailyLimit: 19.8 })).status, 200);
  const list = await request(app).get('/api/alerts/thresholds').set(bearer(f.manager.token));
  assert.equal(list.body.filter((t) => t.scope === 'community' && t.utility === 'electricity').length, 1);
});

test('run-checks detects spike, night usage, threshold and leak - and nothing on normal days', async () => {
  const r = await post(f.manager.token, '/api/alerts/run-checks', {});
  assert.equal(r.status, 200);
  const alerts = await Alert.find({ community: f.elec.community }).lean();
  const keys = alerts.map((a) => a.dedupeKey).sort();
  const E = String(f.elec._id), W = String(f.water._id);
  assert.deepEqual(keys, [
    `night_usage:${E}:${dkey(-5)}`, `spike:${E}:${dkey(-3)}`, `threshold:${E}:${dkey(-3)}`,
    `leak:${W}:${dkey(-4)}`, `leak:${W}:${dkey(-3)}`, `leak:${W}:${dkey(-2)}`,
  ].sort());
  const sev = (k) => alerts.find((a) => a.dedupeKey === k).severity;
  assert.equal(sev(`leak:${W}:${dkey(-4)}`), 'warning');
  assert.equal(sev(`leak:${W}:${dkey(-2)}`), 'critical'); // third consecutive day
  assert.equal(sev(`spike:${E}:${dkey(-3)}`), 'critical');  // 6 kWh vs 1 kWh expected
  const spike = alerts.find((a) => a.type === 'spike');
  assert.match(spike.message, /14:00/); assert.equal(spike.details.spikes[0].value, 6);
});

test('re-running is idempotent and does not reset a handled alert', async () => {
  const a = await Alert.findOne({ type: 'spike' });
  const ack = await request(app).patch(`/api/alerts/${a._id}`).set(bearer(f.manager.token)).send({ status: 'acknowledged' });
  assert.equal(ack.status, 200); assert.equal(String(ack.body.handledBy), f.manager.id);
  const before = await Alert.countDocuments(), nBefore = await Notification.countDocuments();
  const r = await post(f.admin.token, '/api/alerts/run-checks', {});
  assert.equal(r.body.newAlerts, 0);
  assert.equal(await Alert.countDocuments(), before); assert.equal(await Notification.countDocuments(), nBefore);
  assert.equal((await Alert.findById(a._id)).status, 'acknowledged');
  assert.equal((await request(app).patch(`/api/alerts/${a._id}`).set(bearer(f.resident.token)).send({ status: 'resolved' })).status, 403);
  assert.equal((await request(app).patch(`/api/alerts/${a._id}`).set(bearer(f.manager.token)).send({ status: 'bogus' })).status, 400);
});

test('alert visibility: residents see only alerts for their unit; filters and pagination work', async () => {
  const mine = await get(f.resident.token, '/api/alerts?limit=50');
  assert.equal(mine.body.total, 6); // both of their meters belong to unit 101
  await Alert.updateOne({ type: 'leak' }, { meter: f.elec2._id }); // simulate an alert on someone else's meter
  assert.equal((await get(f.resident.token, '/api/alerts?limit=50')).body.total, 5);
  await Alert.updateOne({ meter: f.elec2._id }, { meter: f.water._id });
  const leaks = await get(f.admin.token, '/api/alerts?type=leak&status=open');
  assert.ok(leaks.body.items.length >= 1 && leaks.body.items.every((x) => x.type === 'leak' && x.meter.name));
  assert.equal((await get(f.admin.token, '/api/alerts?limit=2')).body.pages, 3);
  assert.equal((await get(f.admin.token, '/api/alerts?type=nope')).status, 400);
});

test('notification centre: fan-out by role, unread counts, read/read-all, privacy', async () => {
  const adm = await get(f.admin.token, '/api/notifications?kind=alert');
  assert.ok(adm.body.total >= 6 && adm.body.unread >= 6);
  const res = await get(f.resident.token, '/api/notifications');
  assert.ok(res.body.items.length >= 6); assert.ok(res.body.items.every((n) => n.link));
  const n0 = adm.body.items[0];
  assert.equal((await request(app).patch(`/api/notifications/${n0._id}/read`).set(bearer(f.resident.token))).status, 404); // not theirs
  assert.ok((await request(app).patch(`/api/notifications/${n0._id}/read`).set(bearer(f.admin.token))).body.readAt);
  assert.equal((await get(f.admin.token, '/api/notifications/unread-count')).body.unread, adm.body.unread - 1);
  assert.equal((await post(f.admin.token, '/api/notifications/read-all', {})).status, 200);
  assert.equal((await get(f.admin.token, '/api/notifications/unread-count')).body.unread, 0);
  assert.ok((await get(f.resident.token, '/api/notifications/unread-count')).body.unread >= 6); // others unaffected
});

test('reminders: overdue meter reading notifies once per day', async () => {
  await f.A('patch', `/api/structure/meters/${f.elec2._id}`, { readingFrequencyHours: 24 });
  await Meter.collection.updateOne({ _id: new mongoose.Types.ObjectId(f.elec2._id) }, { $set: { createdAt: new Date(Date.now() - 5 * 864e5) } }); // createdAt is immutable via Mongoose
  const r1 = await post(f.manager.token, '/api/alerts/run-checks', {});
  assert.ok(r1.body.reminders >= 2); // admin + manager (unit 102 has no resident)
  const rem = await get(f.manager.token, '/api/notifications?kind=reminder');
  assert.match(rem.body.items[0].title, /Reading overdue: Room 102 power/);
  assert.equal((await post(f.manager.token, '/api/alerts/run-checks', {})).body.reminders, 0);
  await post(f.admin.token, '/api/readings', { meter: f.elec2._id, value: 0.2 }); // a fresh reading clears the condition
  await Notification.deleteMany({ kind: 'reminder' });
  assert.equal((await post(f.manager.token, '/api/alerts/run-checks', {})).body.reminders, 0);
});

test('targets: manual and auto baselines, progress states, validation', async () => {
  const mk = (b) => post(f.admin.token, '/api/targets', { utility: 'electricity', startDate: day(-10), endDate: day(10), ...b });
  const ok = await mk({ name: 'Cut Wing A', building: f.building._id, reductionPercent: 10, baseline: 400 });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.progress.allowed, 360); assert.equal(ok.body.progress.state, 'on_track');
  assert.ok(ok.body.progress.used > 140 && ok.body.progress.used < 170);
  const hard = await mk({ name: 'Impossible', reductionPercent: 10, baseline: 200 });
  assert.equal(hard.body.progress.state, 'off_track');
  const auto = await mk({ name: 'Auto baseline', building: f.building._id, reductionPercent: 5 });
  assert.equal(auto.status, 201); assert.equal(auto.body.baselineSource, 'previous_period'); assert.ok(auto.body.baseline > 0);
  const none = await mk({ name: 'No history', startDate: day(60), endDate: day(90), reductionPercent: 5 });
  assert.equal(none.status, 422);
  assert.equal((await mk({ name: 'Bad dates', startDate: day(5), endDate: day(1), reductionPercent: 5, baseline: 10 })).status, 400);
  assert.equal((await mk({ name: 'Too big', reductionPercent: 95, baseline: 10 })).status, 400);
  assert.equal((await post(f.resident.token, '/api/targets', { name: 'Nope', utility: 'water', startDate: day(1), endDate: day(5), reductionPercent: 5, baseline: 1 })).status, 403);
  const list = await get(f.resident.token, '/api/targets');
  assert.ok(list.body.items.length >= 3 && list.body.items.every((t) => t.progress));
  const r = await post(f.admin.token, '/api/alerts/run-checks', {}); // off-track target notifies staff
  assert.ok(r.body.reminders >= 2);
  assert.ok((await get(f.manager.token, '/api/notifications?kind=target')).body.items.some((n) => /off track: Impossible/.test(n.title)));
});

test('challenges: ranked by % reduction, completion notifies everyone', async () => {
  wingB = (await f.A('post', '/api/structure/buildings', { name: '=Wing B' })).body;
  const fl = (await f.A('post', '/api/structure/floors', { building: wingB._id, level: 1 })).body;
  const u = (await f.A('post', '/api/structure/units', { floor: fl._id, name: 'B1' })).body;
  elecB = (await f.A('post', '/api/structure/meters', { name: 'B1 power', type: 'electricity', unit: u._id, building: wingB._id })).body.meter;
  await series(elecB, -20, -11, () => 1);   // 24/day before
  await series(elecB, -10, -1, () => 0.5);  // 12/day during: -50%
  const mk = (b) => post(f.admin.token, '/api/challenges', { title: 'Switch off', utility: 'electricity', groupBy: 'building', startDate: day(-10), endDate: day(-1), ...b });
  const c = await mk({});
  assert.equal(c.status, 201); assert.equal(c.body.standings.state, 'completed');
  const g = c.body.standings.groups;
  assert.equal(g[0].name, '=Wing B'); assert.equal(g[0].rank, 1); assert.equal(g[0].reductionPercent, 50);
  assert.equal(g[1].name, 'Wing A'); assert.ok(g[1].reductionPercent < 5);
  assert.equal((await mk({ groupBy: 'floor' })).body.standings.groups.length, 2);
  assert.equal((await mk({ startDate: day(5), endDate: day(8) })).body.standings.state, 'upcoming');
  assert.equal((await mk({ endDate: day(-10) })).status, 400);
  assert.equal((await post(f.resident.token, '/api/challenges', {})).status, 403);
  assert.ok((await get(f.resident.token, '/api/challenges')).body.items.length >= 3);
  await post(f.admin.token, '/api/alerts/run-checks', {});
  assert.ok((await get(f.resident.token, '/api/notifications?kind=challenge')).body.items.some((n) => /won with a 50%/.test(n.message)));
});

test('reports: JSON summary, CSV export (formula-safe), range validation', async () => {
  const q = `from=${day(-20).toISOString()}&to=${new Date().toISOString()}`;
  const r = await get(f.admin.token, `/api/reports/summary?${q}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.electricity.byBuilding.length === 2 && r.body.electricity.current.total > 0);
  assert.equal(r.body.alertsByType.leak, 3); assert.equal(r.body.alertsByType.spike, 1);
  assert.ok(r.body.readingsBySource.iot > 0 && r.body.targets.length >= 3);
  const csv = await get(f.admin.token, `/api/reports/summary?${q}&format=csv`);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.text, /^utility,building,usage,unit,share_percent,cost_INR/);
  assert.match(csv.text, /'=Wing B/); // leading "=" is neutralised so spreadsheets do not run it as a formula
  const res = await get(f.resident.token, `/api/reports/summary?${q}`);
  assert.equal(res.body.electricity.byBuilding.length, 1); assert.equal(res.body.electricity.byBuilding[0].name, 'Wing A');
  assert.equal((await get(f.admin.token, `/api/reports/summary?from=${day(-1).toISOString()}&to=${day(-5).toISOString()}`)).status, 400);
});

test('settings: night window / sensitivity are validated and change detection', async () => {
  assert.equal((await f.A('put', '/api/settings', { nightStartHour: 6, nightEndHour: 2 })).status, 400);
  assert.equal((await f.A('put', '/api/settings', { timezone: 'Mars/Phobos' })).status, 400);
  assert.equal((await f.A('put', '/api/settings', { nightRatio: 0.95 })).status, 200);
  await Alert.deleteMany({ type: 'night_usage' });
  await post(f.admin.token, '/api/alerts/run-checks', {});
  assert.equal(await Alert.countDocuments({ type: 'night_usage', meter: f.elec._id }), 0); // 0.9/1.0 < 0.95 so no longer flagged
  await f.A('put', '/api/settings', { nightRatio: 0.6 });
});
