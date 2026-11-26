import { Reading } from '../models/readings.js';
import { Alert, Threshold } from '../models/ops.js';
import { localParts } from './time.js';
import { notifyAlerts } from './notifications.js';
import config from '../config.js';

const pad = (n) => String(n).padStart(2, '0');
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mad = (a, m) => median(a.map((x) => Math.abs(x - m)));
const round = (n) => Math.round(n * 100) / 100;
const FLOOR = { electricity: { spike: 0.5, night: 0.2 }, water: { spike: 20 } };
const LOOKBACK_DAYS = 14, MIN_BASELINE = 5;

async function hourly(meterId, from, to, tz) {
  const rows = await Reading.aggregate([
    { $match: { meter: meterId, ts: { $gte: from, $lt: to } } },
    { $group: { _id: { $dateTrunc: { date: '$ts', unit: 'hour', timezone: tz } }, v: { $sum: '$value' } } },
    { $sort: { _id: 1 } },
  ]);
  return rows.map((r) => { const p = localParts(r._id, tz); return { t: r._id, v: r.v, day: `${p.year}-${pad(p.month)}-${pad(p.day)}`, hour: p.hour }; });
}

export const effectiveLimit = (meter, thresholds) =>
  thresholds.find((t) => t.scope === 'meter' && String(t.meter) === String(meter._id))
  ?? thresholds.find((t) => t.scope === 'building' && String(t.building) === String(meter.building))
  ?? thresholds.find((t) => t.scope === 'community') ?? null;

/** Pure detection over hourly data for one meter. Returns alert candidates for local days >= evalFromDay. */
export function detect(meter, settings, rows, evalFromDay, limit) {
  const unit = meter.unitOfMeasure, util = meter.type, out = [];
  const days = new Map();
  for (const r of rows) { if (!days.has(r.day)) days.set(r.day, []); days.get(r.day).push(r); }
  const keys = [...days.keys()].sort();
  const flaggedLeak = new Set();
  keys.forEach((day, i) => {
    const hrs = days.get(day), prior = keys.slice(Math.max(0, i - LOOKBACK_DAYS), i);
    const emit = day >= evalFromDay;
    const push = (type, severity, title, message, details) => emit && out.push({ meter: meter._id, building: meter.building, utility: util, type, severity, title, message, details, occurredAt: hrs[0].t, dedupeKey: `${type}:${meter._id}:${day}` });
    const label = `${meter.name} on ${day}`;

    const total = hrs.reduce((s, h) => s + h.v, 0);
    if (limit && total > limit.dailyLimit) {
      push('threshold', total >= 1.5 * limit.dailyLimit ? 'critical' : 'warning', `Daily limit exceeded: ${meter.name}`,
        `${label}: ${round(total)} ${unit} used, above the ${limit.dailyLimit} ${unit} daily limit.`, { total: round(total), limit: limit.dailyLimit, scope: limit.scope });
    }

    let nightFlag = false;
    const night = hrs.filter((h) => h.hour >= settings.nightStartHour && h.hour < settings.nightEndHour);
    if (util === 'electricity') {
      const dayHrs = hrs.filter((h) => h.hour >= 8 && h.hour < 20);
      if (night.length >= 3 && dayHrs.length >= 6) {
        const nAvg = night.reduce((s, h) => s + h.v, 0) / night.length, dAvg = dayHrs.reduce((s, h) => s + h.v, 0) / dayHrs.length;
        const hist = prior.map((p) => { const n = days.get(p).filter((h) => h.hour >= settings.nightStartHour && h.hour < settings.nightEndHour); return n.length ? n.reduce((s, h) => s + h.v, 0) / n.length : null; }).filter((v) => v !== null);
        const typical = hist.length >= MIN_BASELINE ? median(hist) : null;
        if (dAvg > 0 && nAvg >= settings.nightRatio * dAvg && nAvg >= FLOOR.electricity.night && (typical === null || nAvg >= 1.5 * typical)) {
          nightFlag = true;
          push('night_usage', 'warning', `High night-time use: ${meter.name}`,
            `${label}: night-time average ${round(nAvg)} ${unit}/h is ${Math.round((nAvg / dAvg) * 100)}% of the daytime average. Lights or equipment may have been left on.`, { nightAvg: round(nAvg), dayAvg: round(dAvg), typicalNightAvg: typical === null ? null : round(typical) });
        }
      }
    } else if (night.length >= 3) {
      const nMin = Math.min(...night.map((h) => h.v));
      const hist = prior.map((p) => { const n = days.get(p).filter((h) => h.hour >= settings.nightStartHour && h.hour < settings.nightEndHour); return n.length >= 3 ? Math.min(...n.map((h) => h.v)) : null; }).filter((v) => v !== null);
      const typical = hist.length >= MIN_BASELINE ? median(hist) : null;
      if (nMin > 0 && nMin >= settings.leakMinPerHour && (typical === null || nMin >= 3 * Math.max(typical, 0.5))) {
        flaggedLeak.add(day);
        nightFlag = true;
        const prev = [keys[i - 1], keys[i - 2]];
        const persistent = prev.every((p) => p && flaggedLeak.has(p));
        push('leak', persistent ? 'critical' : 'warning', `Possible leak: ${meter.name}`,
          `${label}: water kept flowing through the night (at least ${round(nMin)} ${unit}/h in every night hour)${persistent ? ', for 3 days in a row' : ''}. Check for a leaking pipe, tap or cistern.`, { nightMin: round(nMin), typicalNightMin: typical === null ? null : round(typical), persistent });
      }
    }
    const spikes = [];
    for (const h of hrs) {
      if (nightFlag && h.hour >= settings.nightStartHour && h.hour < settings.nightEndHour) continue; // same root cause as the night-time alert
      const base = prior.flatMap((p) => days.get(p).filter((x) => x.hour === h.hour).map((x) => x.v));
      if (base.length < MIN_BASELINE) continue;
      const m = median(base), s = Math.max(1.4826 * mad(base, m), 0.1 * m, 1e-6);
      if (h.v > m + settings.spikeSigma * s && h.v >= 1.8 * m && h.v >= FLOOR[util].spike) spikes.push({ hour: h.hour, value: round(h.v), expected: round(m) });
    }
    if (spikes.length) {
      const peak = spikes.reduce((a, b) => (b.value / (b.expected || 1) > a.value / (a.expected || 1) ? b : a));
      push('spike', peak.value >= 4 * peak.expected ? 'critical' : 'warning', `Sudden spike: ${meter.name}`,
        `${label}: ${peak.value} ${unit} at ${pad(peak.hour)}:00 versus about ${peak.expected} ${unit} normally.`, { spikes: spikes.slice(0, 6) });
    }

  });
  return out;
}

/** Detect and persist alerts for meters over [from, to); new alerts fan out as notifications. */
export async function evaluateMeters(community, meters, { from, to, now = new Date() }) {
  const floor = new Date(now.getTime() - config.alertLookbackDays * 864e5);
  const evalFrom = from < floor ? floor : from;
  if (evalFrom >= to) return { alerts: 0 };
  const tz = community.timezone, s = community.settings;
  const thresholds = await Threshold.find({ community: community._id }).lean();
  const p = localParts(evalFrom, tz), evalFromDay = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const cands = [];
  for (const m of meters) {
    const rows = await hourly(m._id, new Date(evalFrom.getTime() - (LOOKBACK_DAYS + 1) * 864e5), to, tz);
    if (rows.length) cands.push(...detect(m, s, rows, evalFromDay, effectiveLimit(m, thresholds.filter((t) => t.utility === m.type))));
  }
  if (!cands.length) return { alerts: 0 };
  const res = await Alert.bulkWrite(cands.map((c) => ({ updateOne: { filter: { community: community._id, dedupeKey: c.dedupeKey }, update: { $setOnInsert: { ...c, community: community._id, status: 'open' } }, upsert: true } })), { ordered: false });
  const fresh = Object.keys(res.upsertedIds || {}).map((i) => cands[Number(i)]);
  await notifyAlerts(community, fresh, new Map(meters.map((m) => [String(m._id), m])));
  return { alerts: fresh.length };
}
