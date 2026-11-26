import { Notification } from '../models/ops.js';
import { User } from '../models/user.js';

/** Users who should hear about something on a building/unit: admins, managers covering the building, and the unit's residents. */
export async function recipients(communityId, { building, unit }) {
  const or = [{ role: 'admin' }, { role: 'manager', $or: [{ buildings: { $size: 0 } }, { buildings: building }] }];
  if (unit) or.push({ role: 'resident', unit });
  return User.find({ community: communityId, active: true, $or: or }).select('_id role').lean();
}

/** Idempotent: items with a dedupeKey are upserted per user, so repeated checks never duplicate. */
export async function notify(communityId, items) {
  if (!items.length) return 0;
  const ops = items.map((i) => {
    const doc = { community: communityId, user: i.user, kind: i.kind, severity: i.severity || 'info', title: i.title.slice(0, 160), message: i.message?.slice(0, 500), link: i.link, dedupeKey: i.dedupeKey };
    return i.dedupeKey
      ? { updateOne: { filter: { user: i.user, dedupeKey: i.dedupeKey }, update: { $setOnInsert: doc }, upsert: true } }
      : { insertOne: { document: doc } };
  });
  const r = await Notification.bulkWrite(ops, { ordered: false });
  return (r.upsertedCount || 0) + (r.insertedCount || 0);
}

const RANK = { critical: 0, warning: 1, info: 2 };
export async function notifyAlerts(community, alerts, meterById) {
  const sorted = [...alerts].sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.occurredAt - a.occurredAt);
  const memo = new Map(), items = [];
  for (const a of sorted.slice(0, 25)) {
    const m = meterById.get(String(a.meter));
    const key = `${a.building}:${m?.unit || ''}`;
    if (!memo.has(key)) memo.set(key, await recipients(community._id, { building: a.building, unit: m?.unit }));
    for (const u of memo.get(key)) items.push({ user: u._id, kind: 'alert', severity: a.severity, title: a.title, message: a.message, link: '/alerts', dedupeKey: `alert:${a.dedupeKey}` });
  }
  if (sorted.length > 25) {
    const staff = await User.find({ community: community._id, active: true, role: { $in: ['admin', 'manager'] } }).select('_id').lean();
    for (const u of staff) items.push({ user: u._id, kind: 'alert', severity: 'info', title: `${sorted.length - 25} more alerts detected`, message: 'Open the Alerts page to review all new findings.', link: '/alerts', dedupeKey: `digest:${sorted[0].dedupeKey}` });
  }
  return notify(community._id, items);
}
