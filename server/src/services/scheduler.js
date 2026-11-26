import { Meter } from '../models/structure.js';
import { Reading } from '../models/readings.js';
import { Community } from '../models/community.js';
import { Target, Challenge } from '../models/ops.js';
import { User } from '../models/user.js';
import { recipients, notify } from './notifications.js';
import { targetProgress } from './progress.js';
import { standings } from './challenges.js';
import { dayKey } from './time.js';
import config from '../config.js';

/** Reminders: overdue meter readings, targets at risk / ending soon, finished challenges. Idempotent per day via dedupeKeys. */
export async function runChecks(communityId, now = new Date()) {
  const comm = await Community.findById(communityId).lean();
  if (!comm) return { reminders: 0 };
  const today = dayKey(now, comm.timezone);
  const items = [];
  const staffIds = (await User.find({ community: communityId, active: true, role: { $in: ['admin', 'manager'] } }).select('_id').lean()).map((u) => u._id);

  // 1. Meters with an expected reading frequency that have gone quiet
  const meters = await Meter.find({ community: communityId, active: true, readingFrequencyHours: { $ne: null } }).lean();
  if (meters.length) {
    const last = new Map((await Reading.aggregate([{ $match: { meter: { $in: meters.map((m) => m._id) } } }, { $group: { _id: '$meter', ts: { $max: '$ts' } } }])).map((r) => [String(r._id), r.ts]));
    for (const m of meters) {
      const since = last.get(String(m._id)) || m.createdAt;
      if (now - since <= m.readingFrequencyHours * 3600e3) continue;
      const to = await recipients(communityId, { building: m.building, unit: m.unit });
      for (const u of to) items.push({ user: u._id, kind: 'reminder', severity: 'warning', title: `Reading overdue: ${m.name}`, message: `No reading since ${since.toISOString().slice(0, 10)}. One is expected every ${m.readingFrequencyHours} hours.`, link: '/readings', dedupeKey: `stale:${m._id}:${today}` });
    }
  }

  // 2. Targets: risk and deadlines
  const targets = await Target.find({ community: communityId, startDate: { $lte: now }, endDate: { $gt: now } }).lean();
  for (const t of targets) {
    const p = await targetProgress(t, comm, now);
    const daysLeft = Math.ceil((new Date(t.endDate) - now) / 864e5);
    if (p.state === 'off_track' || p.state === 'at_risk') for (const u of staffIds) items.push({ user: u, kind: 'target', severity: p.state === 'off_track' ? 'critical' : 'warning', title: `Target ${p.state === 'off_track' ? 'off track' : 'at risk'}: ${t.name}`, message: `Projected ${p.projected} versus an allowance of ${p.allowed}.`, link: '/targets', dedupeKey: `target:${t._id}:${p.state}:${today}` });
    if (daysLeft <= 3) for (const u of staffIds) items.push({ user: u, kind: 'reminder', severity: 'info', title: `Target ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}: ${t.name}`, message: `${p.percentOfAllowed ?? 0}% of the allowance used so far.`, link: '/targets', dedupeKey: `target-end:${t._id}` });
  }

  // 3. Challenges that finished in the last 7 days
  const done = await Challenge.find({ community: communityId, endDate: { $lte: now, $gte: new Date(now - 7 * 864e5) } }).lean();
  if (done.length) {
    const everyone = (await User.find({ community: communityId, active: true }).select('_id').lean()).map((u) => u._id);
    for (const c of done) {
      const winner = (await standings(c, now)).groups.find((g) => g.rank === 1);
      for (const u of everyone) items.push({ user: u, kind: 'challenge', severity: 'info', title: `Challenge finished: ${c.title}`, message: winner ? `${winner.name} won with a ${winner.reductionPercent}% reduction.` : 'See the final standings.', link: '/challenges', dedupeKey: `challenge-end:${c._id}` });
    }
  }
  return { reminders: await notify(communityId, items) };
}

export function startScheduler() {
  if (config.isTest) return () => {};
  const tick = async () => {
    try { for await (const c of Community.find().select('_id').cursor()) await runChecks(c._id); }
    catch (e) { console.error('[scheduler] check failed:', e.message); }
  };
  const first = setTimeout(tick, 15_000), timer = setInterval(tick, config.schedulerMinutes * 60_000);
  first.unref(); timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
