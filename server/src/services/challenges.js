import { Meter, Building, Floor } from '../models/structure.js';
import { Reading } from '../models/readings.js';

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** Ranks buildings/floors by % reduction in average usage rate versus an equal-length period before the challenge. */
export async function standings(ch, now = new Date()) {
  const start = new Date(ch.startDate), end = new Date(ch.endDate);
  const state = now < start ? 'upcoming' : now >= end ? 'completed' : 'active';
  if (state === 'upcoming') return { state, groups: [] };
  const span = end - start, cutoff = new Date(Math.min(now, end)), elapsed = cutoff - start;
  const meters = await Meter.find({ community: ch.community, type: ch.utility, countInTotals: true }).select('building floor').lean();
  const key = (m) => String(ch.groupBy === 'floor' ? m.floor || '' : m.building);
  const byMeter = new Map(meters.map((m) => [String(m._id), m]));
  const rows = await Reading.aggregate([
    { $match: { community: ch.community, meter: { $in: meters.map((m) => m._id) }, ts: { $gte: new Date(start - span), $lt: cutoff } } },
    { $group: { _id: '$meter', cur: { $sum: { $cond: [{ $gte: ['$ts', start] }, '$value', 0] } }, prev: { $sum: { $cond: [{ $lt: ['$ts', start] }, '$value', 0] } } } },
  ]);
  const groups = new Map();
  for (const r of rows) {
    const k = key(byMeter.get(String(r._id)));
    if (!k) continue;
    const g = groups.get(k) || { id: k, cur: 0, prev: 0 };
    g.cur += r.cur; g.prev += r.prev; groups.set(k, g);
  }
  const ids = [...groups.keys()], names = new Map();
  if (ch.groupBy === 'building') (await Building.find({ _id: { $in: ids } }).select('name').lean()).forEach((b) => names.set(String(b._id), b.name));
  else (await Floor.find({ _id: { $in: ids } }).populate('building', 'name').lean()).forEach((f) => names.set(String(f._id), `${f.building?.name} · ${f.label || `Floor ${f.level}`}`));
  const out = [...groups.values()].map((g) => {
    const baseRate = g.prev / span, curRate = elapsed >= 3600e3 ? g.cur / elapsed : null;
    const reduction = baseRate > 0 && curRate !== null ? ((baseRate - curRate) / baseRate) * 100 : null;
    return { id: g.id, name: names.get(g.id) || 'Unknown', used: round(g.cur, 2), baseline: round(baseRate * elapsed, 2), reductionPercent: reduction === null ? null : round(reduction) };
  }).sort((a, b) => (b.reductionPercent ?? -Infinity) - (a.reductionPercent ?? -Infinity));
  out.forEach((g, i) => { g.rank = g.reductionPercent === null ? null : i + 1; });
  return { state, groups: out };
}
