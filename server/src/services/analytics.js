import { Reading } from '../models/readings.js';
import { Meter, Building, Floor, Unit, UNIT_OF } from '../models/structure.js';
import { Community } from '../models/community.js';
import { AppError } from '../middleware/errors.js';
import { meterScope } from './scope.js';
import { localParts, zonedToUtc, addLocalDays } from './time.js';

export const PERIOD_UNIT = { hourly: 'hour', daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };
const UNIT_MS = { hour: 3600e3, day: 864e5, week: 7 * 864e5, month: 30.4 * 864e5, year: 365.25 * 864e5 };
const MAX_BUCKETS = 800;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export const getCommunity = (user) => Community.findById(user.community).lean();

export function defaultRange(period, tz, now = new Date()) {
  const p = localParts(now, tz);
  const from = {
    hourly: () => new Date(now.getTime() - 48 * 3600e3),
    daily: () => addLocalDays(now, -29, tz),
    weekly: () => addLocalDays(now, -7 * 11, tz),
    monthly: () => zonedToUtc(p.year, p.month - 11, 1, 0, 0, 0, tz),
    yearly: () => zonedToUtc(p.year - 4, 1, 1, 0, 0, 0, tz),
  }[period]();
  return { from, to: now };
}
export const startOfMonth = (d, tz, offset = 0) => { const p = localParts(d, tz); return zonedToUtc(p.year, p.month + offset, 1, 0, 0, 0, tz); };

/** Meters a user may query, with optional filters. Aggregate/main meters (countInTotals=false) are excluded unless picked explicitly. */
export async function selectMeters(user, q = {}) {
  const f = meterScope(user);
  if (q.utility) f.type = q.utility;
  for (const k of ['building', 'floor', 'unit']) if (q[k]) f[k] = q[k];
  if (q.meter) f._id = q.meter; else f.countInTotals = true;
  return Meter.find(f).select('name serial type building floor unit unitOfMeasure').lean();
}

const sourceFilter = (s) => (s === 'real' ? { source: { $ne: 'simulated' } } : s === 'simulated' ? { source: 'simulated' } : {});
export const readingMatch = (communityId, meters, from, to, source) => ({ community: communityId, meter: { $in: meters.map((m) => m._id) }, ts: { $gte: from, $lt: to }, ...sourceFilter(source) });

export function slabCost(tariff, units) {
  if (!tariff || units <= 0) return 0;
  let cost = tariff.fixedCharge || 0, prev = 0;
  for (const s of tariff.slabs) {
    const cap = s.upTo ?? Infinity;
    cost += Math.max(0, Math.min(units, cap) - prev) * s.rate;
    prev = cap;
    if (units <= cap) break;
  }
  return cost;
}

/** Usage per (meter, calendar month): the unit that slab tariffs are applied to. Partial months are billed as-is (estimate). */
export async function perMeterMonth(comm, meters, from, to, source) {
  if (!meters.length) return [];
  return Reading.aggregate([
    { $match: readingMatch(comm._id, meters, from, to, source) },
    { $group: { _id: { meter: '$meter', month: { $dateTrunc: { date: '$ts', unit: 'month', timezone: comm.timezone } } }, total: { $sum: '$value' } } },
  ]);
}
export const costOf = (comm, utility, rows) => rows.reduce((s, r) => s + slabCost(comm.settings.tariffs[utility], r.total), 0);

export async function usageSeries(user, q) {
  const comm = await getCommunity(user), tz = comm.timezone, unit = PERIOD_UNIT[q.period];
  const def = defaultRange(q.period, tz);
  const from = q.from ?? def.from, to = q.to ?? def.to;
  if (from >= to) throw new AppError(400, 'Start date must be before end date', 'validation');
  if ((to - from) / UNIT_MS[unit] > MAX_BUCKETS) throw new AppError(400, `That range has too many ${q.period} buckets. Choose a shorter range or a longer period.`, 'validation');
  const meters = await selectMeters(user, q);
  const base = { utility: q.utility, period: q.period, unit: UNIT_OF[q.utility], from, to, timezone: tz, meters: meters.length };
  if (!meters.length) return { ...base, series: [], summary: { total: 0, readings: 0, simulatedReadings: 0, realReadings: 0, average: 0, peak: null, cost: 0 }, currency: comm.settings.currency };
  const trunc = { date: '$ts', unit, timezone: tz, ...(unit === 'week' ? { startOfWeek: 'monday' } : {}) };
  const [rows, months] = await Promise.all([
    Reading.aggregate([
      { $match: readingMatch(comm._id, meters, from, to, q.source) },
      { $group: { _id: { $dateTrunc: trunc }, total: { $sum: '$value' }, readings: { $sum: 1 }, simulated: { $sum: { $cond: [{ $eq: ['$source', 'simulated'] }, 1, 0] } } } },
      { $sort: { _id: 1 } },
    ]),
    perMeterMonth(comm, meters, from, to, q.source),
  ]);
  const series = rows.map((r) => ({ start: r._id, total: round(r.total), readings: r.readings, simulatedReadings: r.simulated }));
  const total = rows.reduce((s, r) => s + r.total, 0), readings = rows.reduce((s, r) => s + r.readings, 0), simulated = rows.reduce((s, r) => s + r.simulated, 0);
  const peak = series.reduce((a, b) => (!a || b.total > a.total ? b : a), null);
  return {
    ...base, series, currency: comm.settings.currency,
    summary: { total: round(total), readings, simulatedReadings: simulated, realReadings: readings - simulated, average: series.length ? round(total / series.length) : 0, peak: peak && { start: peak.start, total: peak.total }, cost: round(costOf(comm, q.utility, months)) },
  };
}

async function totals(comm, utility, meters, from, to, source) {
  const months = await perMeterMonth(comm, meters, from, to, source);
  return { total: months.reduce((s, r) => s + r.total, 0), cost: costOf(comm, utility, months) };
}

/** Current vs previous period of equal length (or explicit previous range): savings, cost and carbon. */
export async function compare(user, q, comm) {
  comm ||= await getCommunity(user);
  const span = q.to - q.from, pf = q.prevFrom ?? new Date(q.from - span), pt = q.prevTo ?? q.from;
  const meters = await selectMeters(user, q);
  const [cur, prev] = await Promise.all([totals(comm, q.utility, meters, q.from, q.to, q.source), totals(comm, q.utility, meters, pf, pt, q.source)]);
  const saved = prev.total - cur.total;
  const kg = q.utility === 'electricity' ? comm.settings.carbonKgPerKwh : null;
  return {
    utility: q.utility, unit: UNIT_OF[q.utility], currency: comm.settings.currency, current: { from: q.from, to: q.to, total: round(cur.total), cost: round(cur.cost) },
    previous: { from: pf, to: pt, total: round(prev.total), cost: round(prev.cost) },
    saved: round(saved), savedPercent: prev.total > 0 ? round((saved / prev.total) * 100, 1) : null, costSaved: round(prev.cost - cur.cost),
    carbonSavedKg: kg === null ? null : round(saved * kg), carbonKg: kg === null ? null : round(cur.total * kg),
  };
}

/** Totals + cost grouped by building / floor / unit / meter. */
export async function breakdown(user, q, comm) {
  comm ||= await getCommunity(user);
  const meters = await selectMeters(user, q);
  const rows = await perMeterMonth(comm, meters, q.from, q.to, q.source);
  const byMeter = new Map(meters.map((m) => [String(m._id), m]));
  const keyOf = { building: (m) => m.building, floor: (m) => m.floor, unit: (m) => m.unit, meter: (m) => m._id };
  const groups = new Map();
  for (const r of rows) {
    const m = byMeter.get(String(r._id.meter));
    const key = keyOf[q.groupBy](m);
    if (!key) continue; // e.g. building-level meter in a per-unit breakdown
    const g = groups.get(String(key)) || { id: key, total: 0, cost: 0 };
    g.total += r.total; g.cost += slabCost(comm.settings.tariffs[q.utility], r.total);
    groups.set(String(key), g);
  }
  const ids = [...groups.keys()];
  const names = new Map();
  if (q.groupBy === 'building') (await Building.find({ _id: { $in: ids } }).select('name').lean()).forEach((b) => names.set(String(b._id), b.name));
  if (q.groupBy === 'floor') {
    const fl = await Floor.find({ _id: { $in: ids } }).populate('building', 'name').lean();
    fl.forEach((f) => names.set(String(f._id), `${f.building?.name} · ${f.label || `Floor ${f.level}`}`));
  }
  if (q.groupBy === 'unit') {
    const us = await Unit.find({ _id: { $in: ids } }).populate('building', 'name').lean();
    us.forEach((u) => names.set(String(u._id), `${u.building?.name} · ${u.name}`));
  }
  if (q.groupBy === 'meter') meters.forEach((m) => names.set(String(m._id), m.name));
  const sum = [...groups.values()].reduce((s, g) => s + g.total, 0);
  const items = [...groups.values()].sort((a, b) => b.total - a.total).slice(0, 100)
    .map((g) => ({ id: g.id, name: names.get(String(g.id)) || 'Unknown', total: round(g.total), cost: round(g.cost), share: sum ? round((g.total / sum) * 100, 1) : 0 }));
  return { utility: q.utility, unit: UNIT_OF[q.utility], currency: comm.settings.currency, groupBy: q.groupBy, total: round(sum), items };
}

/** Sum usage + last reading time for a set of meters. */
export async function sumUsage(comm, meters, from, to, source) {
  if (!meters.length || from >= to) return { total: 0, lastTs: null };
  const [r] = await Reading.aggregate([{ $match: readingMatch(comm._id, meters, from, to, source) }, { $group: { _id: null, total: { $sum: '$value' }, lastTs: { $max: '$ts' } } }]);
  return { total: r?.total ?? 0, lastTs: r?.lastTs ?? null };
}
