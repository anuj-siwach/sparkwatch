import { Meter } from '../models/structure.js';

/** Mongo filter for the meters a user may see. Enforces community and building/unit isolation. */
export function meterScope(user) {
  const f = { community: user.community };
  if (user.role === 'resident') {
    if (!user.unit) return { ...f, _id: { $in: [] } };
    f.unit = user.unit;
  } else if (user.role === 'manager' && user.buildings?.length) f.building = { $in: user.buildings };
  return f;
}

/** Whether the user may access a single building. */
export const canSeeBuilding = (user, buildingId) =>
  user.role === 'admin' || (user.role === 'manager' && (!user.buildings?.length || user.buildings.some((b) => String(b) === String(buildingId))));

export async function scopedMeter(user, id) {
  return Meter.findOne({ ...meterScope(user), _id: id });
}

/** Reading query filter limited to what the user may see. */
export async function readingScope(user) {
  if (user.role === 'admin') return { community: user.community };
  const ids = await Meter.find(meterScope(user)).distinct('_id');
  return { community: user.community, meter: { $in: ids } };
}

export async function alertScope(user) {
  if (user.role === 'admin') return { community: user.community };
  return { community: user.community, meter: { $in: await Meter.find(meterScope(user)).distinct('_id') } };
}
