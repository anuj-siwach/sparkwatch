import { Meter } from '../models/structure.js';
import { sumUsage } from './analytics.js';

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Progress of a saving target against pro-rata usage. Only uses persisted readings; missing data lowers "used". */
export async function targetProgress(t, comm, now = new Date()) {
  const meters = await Meter.find({ community: t.community, type: t.utility, countInTotals: true, ...(t.building ? { building: t.building } : {}) }).select('_id').lean();
  const start = new Date(t.startDate), end = new Date(t.endDate), cutoff = new Date(Math.min(now, end));
  const { total: used, lastTs } = await sumUsage(comm, meters, start, cutoff, 'all');
  const elapsed = Math.min(1, Math.max(0, (cutoff - start) / (end - start)));
  const allowed = t.baseline * (1 - t.reductionPercent / 100);
  const projected = elapsed >= 0.05 ? used / elapsed : null;
  let state;
  if (now < start) state = 'upcoming';
  else if (now >= end) state = used <= allowed ? 'achieved' : 'missed';
  else if (projected === null) state = 'in_progress';
  else state = projected <= allowed ? 'on_track' : projected <= allowed * 1.1 ? 'at_risk' : 'off_track';
  return {
    state, used: round(used), allowed: round(allowed), percentOfAllowed: allowed ? round((used / allowed) * 100, 1) : null,
    elapsedPercent: round(elapsed * 100, 1), projected: projected === null ? null : round(projected),
    savedVsBaseline: round(t.baseline * elapsed - used), dataThrough: lastTs, meters: meters.length,
  };
}
