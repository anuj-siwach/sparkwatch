import { ImportBatch } from '../models/readings.js';
import { Community } from '../models/community.js';
import { writeReadings, afterIngest } from './ingest.js';
import { localParts } from './time.js';

export const MAX_POINTS = 60_000;
const ELEC = [0.25, 0.2, 0.2, 0.2, 0.22, 0.3, 0.5, 0.7, 0.6, 0.45, 0.4, 0.4, 0.45, 0.4, 0.4, 0.45, 0.55, 0.75, 0.95, 1, 0.95, 0.8, 0.55, 0.35];
const WATER = [0.02, 0.01, 0.01, 0.01, 0.03, 0.2, 0.8, 1, 0.7, 0.35, 0.25, 0.3, 0.45, 0.3, 0.2, 0.2, 0.3, 0.5, 0.8, 0.9, 0.6, 0.35, 0.15, 0.05];
const PEAK = { electricity: { unit: 0.8, floor: 5, building: 25 }, water: { unit: 22, floor: 120, building: 600 } }; // per hour at profile 1.0

const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());

/** Deterministic synthetic readings for one meter. Returns plain {ts, value} rows. */
export function generateSeries(meter, { from, to, intervalMinutes, anomalies, seed, tz }) {
  const step = intervalMinutes * 60e3, r = rng(hash(`${meter._id}:${seed}`)), h = hash(`${meter._id}:${seed}:a`);
  const level = meter.unit ? 'unit' : meter.floor ? 'floor' : 'building';
  const peak = PEAK[meter.type][level], profile = meter.type === 'electricity' ? ELEC : WATER;
  const out = [];
  for (let t = Math.ceil(from.getTime() / step) * step; t < to.getTime(); t += step) {
    const ts = new Date(t), p = localParts(ts, tz);
    const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    const dAgo = Math.floor((to.getTime() - t) / 864e5);
    let rel = profile[p.hour] * (dow === 0 || dow === 6 ? 1.12 : 1), mult = 1;
    if (meter.type === 'water' && rel < 0.05) rel = r() < 0.3 ? 0.03 : 0;
    if (anomalies) {
      if (meter.type === 'electricity' && h % 3 === 0 && dAgo >= 4 && dAgo <= 6 && p.hour < 5) rel = 0.9;
      if (meter.type === 'electricity' && h % 5 === 1 && dAgo === 3 && p.hour === 14) mult = 5;
      if (meter.type === 'water' && h % 3 === 0 && dAgo >= 1 && dAgo <= 5 && p.hour < 5) rel = Math.max(rel, 0.4);
      if (meter.type === 'water' && h % 7 === 2 && dAgo === 2 && p.hour === 8) mult = 6;
    }
    out.push({ timestamp: ts, value: Math.max(0, peak * rel * (intervalMinutes / 60) * mult * Math.exp(0.12 * gauss(r))) });
  }
  return out;
}

export async function simulate({ community, meters, from, to, intervalMinutes = 60, anomalies = false, seed = 1, userId }) {
  const comm = community.timezone ? community : await Community.findById(community);
  const estimate = meters.length * Math.ceil((to - from) / (intervalMinutes * 60e3));
  if (estimate > MAX_POINTS) throw Object.assign(new Error(`That would create about ${estimate} readings (max ${MAX_POINTS}). Use fewer meters, a shorter range or a longer interval.`), { status: 400, expose: true });
  const batch = await ImportBatch.create({ community: comm._id, source: 'simulated', createdBy: userId, params: { from, to, intervalMinutes, anomalies, seed, meters: meters.length } });
  const docs = [];
  for (const m of meters) {
    for (const row of generateSeries(m, { from, to, intervalMinutes, anomalies, seed, tz: comm.timezone })) {
      docs.push({ meter: m._id, building: m.building, ts: row.timestamp, value: Math.round(row.value * 1000) / 1000, unit: m.unitOfMeasure });
    }
  }
  const { inserted, duplicates } = await writeReadings(docs, { community: comm._id, source: 'simulated', batch: batch._id, createdBy: userId });
  const ev = await afterIngest(comm, meters, docs);
  batch.counts = { received: docs.length, inserted, duplicates, invalid: 0 };
  batch.status = 'completed';
  await batch.save();
  return { batch, alertsCreated: ev.alerts };
}
