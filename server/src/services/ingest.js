import { Reading } from '../models/readings.js';
import { MAX_PER_READING, UNIT_OF } from '../models/structure.js';
import { parseTimestamp } from './time.js';
import { evaluateMeters } from './anomaly.js';

const MIN_TS = new Date('2000-01-01T00:00:00Z');

/** Validate one raw reading. Returns { doc } or { error }. Timestamps are truncated to the minute. */
export function normalizeReading(raw, meter, tz, now = new Date()) {
  const rawTs = raw?.timestamp, rawVal = raw?.value;
  if (rawTs === undefined || rawTs === null || rawTs === '') return { error: 'Missing timestamp' };
  if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') return { error: 'Missing value' };
  const ts = parseTimestamp(rawTs, tz);
  if (!ts) return { error: `Invalid timestamp "${String(rawTs).slice(0, 40)}" (use ISO 8601, e.g. 2026-11-25T14:00)` };
  const value = typeof rawVal === 'number' ? rawVal : Number(String(rawVal).trim());
  if (!Number.isFinite(value)) return { error: `Value "${String(rawVal).slice(0, 20)}" is not a number` };
  if (value < 0) return { error: 'Value cannot be negative' };
  if (value > MAX_PER_READING[meter.type]) return { error: `Value exceeds the plausible maximum of ${MAX_PER_READING[meter.type]} ${UNIT_OF[meter.type]} per reading` };
  if (ts > new Date(now.getTime() + 5 * 60e3)) return { error: 'Timestamp is in the future' };
  if (ts < MIN_TS) return { error: 'Timestamp is too old' };
  ts.setUTCSeconds(0, 0);
  return { doc: { meter: meter._id, building: meter.building, ts, value: Math.round(value * 1000) / 1000, unit: meter.unitOfMeasure } };
}

/** Idempotent bulk upsert keyed on (meter, ts). Existing readings are never overwritten. */
export async function writeReadings(docs, base) {
  let inserted = 0, duplicates = 0;
  for (let i = 0; i < docs.length; i += 1000) {
    const chunk = docs.slice(i, i + 1000);
    const ops = chunk.map((d) => ({ updateOne: { filter: { meter: d.meter, ts: d.ts }, update: { $setOnInsert: { ...base, ...d } }, upsert: true } }));
    try {
      const r = await Reading.bulkWrite(ops, { ordered: false });
      inserted += r.upsertedCount;
      duplicates += chunk.length - r.upsertedCount;
    } catch (err) {
      const writeErrors = err.writeErrors || [];
      if (err.name !== 'MongoBulkWriteError' || writeErrors.some((e) => e.code !== 11000)) throw err; // only concurrent-duplicate races are tolerated
      const up = err.result?.upsertedCount ?? 0;
      inserted += up;
      duplicates += chunk.length - up;
    }
  }
  return { inserted, duplicates };
}

/** Run anomaly/threshold detection for the time ranges that were just written. */
export async function afterIngest(community, meters, docs) {
  const ranges = new Map();
  for (const d of docs) {
    const k = String(d.meter), r = ranges.get(k);
    if (!r) ranges.set(k, { min: d.ts, max: d.ts });
    else { if (d.ts < r.min) r.min = d.ts; if (d.ts > r.max) r.max = d.ts; }
  }
  const list = meters.filter((m) => ranges.has(String(m._id)));
  if (!list.length) return { alerts: 0 };
  const from = new Date(Math.min(...[...ranges.values()].map((r) => r.min)));
  const to = new Date(Math.max(...[...ranges.values()].map((r) => r.max)) + 3600e3);
  return evaluateMeters(community, list, { from, to });
}
