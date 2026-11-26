import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { Building, Floor, Unit, Meter, generateIngestKey } from '../models/structure.js';
import { Reading } from '../models/readings.js';
import { User } from '../models/user.js';
import { adminOnly } from '../middleware/auth.js';
import { AppError, notFound } from '../middleware/errors.js';
import { parse, oid, page, paged, utility, bool } from '../middleware/validate.js';
import { meterScope } from '../services/scope.js';

const r = Router();
const own = (req, extra = {}) => ({ community: req.user.community, ...extra });
const idParam = (req) => parse(z.object({ id: oid }), req.params).id;

r.get('/tree', async (req, res) => {
  const u = req.user;
  const meterFilter = { ...meterScope(u), ...(u.role === 'admin' ? {} : { active: true }) };
  const meters = await Meter.find(meterFilter).sort('name').lean();
  let bFilter = own(req, u.role === 'admin' ? {} : { active: true });
  if (u.role === 'resident') {
    const unit = u.unit && (await Unit.findOne(own(req, { _id: u.unit })).lean());
    bFilter = { _id: { $in: unit ? [unit.building] : [] } };
  } else if (u.role === 'manager' && u.buildings?.length) bFilter._id = { $in: u.buildings };
  const buildings = await Building.find(bFilter).sort('name').lean();
  const ids = buildings.map((b) => b._id);
  const [floors, units] = await Promise.all([
    Floor.find({ building: { $in: ids } }).sort('level').lean(),
    Unit.find({ building: { $in: ids }, ...(u.role === 'resident' ? { _id: u.unit } : {}) }).sort('name').lean(),
  ]);
  const by = (arr, key) => arr.reduce((m, x) => { const k = String(x[key] ?? ''); (m[k] ||= []).push(x); return m; }, {});
  const mByUnit = by(meters.filter((m) => m.unit), 'unit');
  const mByFloor = by(meters.filter((m) => !m.unit && m.floor), 'floor');
  const mByBuilding = by(meters.filter((m) => !m.unit && !m.floor), 'building');
  const uByFloor = by(units, 'floor'), fByB = by(floors, 'building');
  res.json({
    buildings: buildings.map((b) => ({
      ...b, meters: mByBuilding[b._id] || [],
      floors: (fByB[b._id] || []).filter((f) => u.role !== 'resident' || (uByFloor[f._id] || []).length).map((f) => ({
        ...f, meters: mByFloor[f._id] || [],
        units: (uByFloor[f._id] || []).map((x) => ({ ...x, meters: mByUnit[x._id] || [] })),
      })),
    })),
  });
});

r.get('/meters', async (req, res) => {
  const q = parse(page.extend({ building: oid.optional(), unit: oid.optional(), type: utility.optional(), search: z.string().max(60).optional() }), req.query);
  const f = meterScope(req.user);
  if (req.user.role !== 'admin') f.active = true;
  if (q.building) f.building = q.building;
  if (q.unit) f.unit = q.unit;
  if (q.type) f.type = q.type;
  if (q.search) f.$or = [{ name: new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }, { serial: new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }];
  const [items, total] = await Promise.all([
    Meter.find(f).sort('name').skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Meter.countDocuments(f),
  ]);
  res.json(paged(items, total, q));
});

// ---- Admin-only writes ----
r.post('/buildings', adminOnly, async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(1).max(80) }), req.body);
  res.status(201).json(await Building.create({ ...d, community: req.user.community }));
});
r.patch('/buildings/:id', adminOnly, async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(1).max(80).optional(), active: bool.optional() }), req.body);
  const b = await Building.findOneAndUpdate(own(req, { _id: idParam(req) }), d, { returnDocument: 'after', runValidators: true });
  if (!b) throw notFound('Building');
  res.json(b);
});
r.delete('/buildings/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  if ((await Floor.exists({ building: id })) || (await Meter.exists({ building: id }))) throw new AppError(409, 'Remove this building’s floors and meters first, or deactivate it instead.', 'in_use');
  if (!(await Building.findOneAndDelete(own(req, { _id: id })))) throw notFound('Building');
  res.json({ ok: true });
});

r.post('/floors', adminOnly, async (req, res) => {
  const d = parse(z.object({ building: oid, level: z.coerce.number().int().min(-5).max(200), label: z.string().trim().max(40).optional() }), req.body);
  if (!(await Building.exists(own(req, { _id: d.building })))) throw notFound('Building');
  res.status(201).json(await Floor.create({ ...d, community: req.user.community }));
});
r.delete('/floors/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  if ((await Unit.exists({ floor: id })) || (await Meter.exists({ floor: id }))) throw new AppError(409, 'Remove this floor’s units and meters first.', 'in_use');
  if (!(await Floor.findOneAndDelete(own(req, { _id: id })))) throw notFound('Floor');
  res.json({ ok: true });
});

r.post('/units', adminOnly, async (req, res) => {
  const d = parse(z.object({ floor: oid, name: z.string().trim().min(1).max(60) }), req.body);
  const floor = await Floor.findOne(own(req, { _id: d.floor }));
  if (!floor) throw notFound('Floor');
  res.status(201).json(await Unit.create({ community: req.user.community, building: floor.building, floor: floor._id, name: d.name }));
});
r.delete('/units/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  if ((await Meter.exists({ unit: id })) || (await User.exists({ unit: id }))) throw new AppError(409, 'This unit still has meters or residents assigned.', 'in_use');
  if (!(await Unit.findOneAndDelete(own(req, { _id: id })))) throw notFound('Unit');
  res.json({ ok: true });
});

const meterBody = z.object({
  name: z.string().trim().min(1).max(80),
  serial: z.string().trim().min(2).max(40).regex(/^[\w.-]+$/, 'Serial may contain letters, numbers, . _ -').optional(),
  type: utility,
  building: oid, floor: oid.nullish(), unit: oid.nullish(),
  countInTotals: bool.default(true),
  readingFrequencyHours: z.coerce.number().int().min(1).max(8784).nullish(),
});

/** Resolve placement and verify every referenced entity belongs to this community. */
async function resolvePlacement(req, d) {
  if (d.unit) {
    const unit = await Unit.findOne(own(req, { _id: d.unit }));
    if (!unit) throw notFound('Unit');
    return { building: unit.building, floor: unit.floor, unit: unit._id };
  }
  if (d.floor) {
    const floor = await Floor.findOne(own(req, { _id: d.floor }));
    if (!floor) throw notFound('Floor');
    return { building: floor.building, floor: floor._id, unit: null };
  }
  if (!(await Building.exists(own(req, { _id: d.building })))) throw notFound('Building');
  return { building: d.building, floor: null, unit: null };
}

r.post('/meters', adminOnly, async (req, res) => {
  const d = parse(meterBody, req.body);
  const place = await resolvePlacement(req, d);
  const _id = new (await import('mongoose')).default.Types.ObjectId();
  const k = generateIngestKey(_id);
  const meter = await Meter.create({ ...d, ...place, _id, serial: d.serial || `MTR-${crypto.randomBytes(3).toString('hex')}`, community: req.user.community, ingestKeyHash: k.hash, ingestKeyPrefix: k.prefix });
  res.status(201).json({ meter, ingestKey: k.key });
});
r.patch('/meters/:id', adminOnly, async (req, res) => {
  const d = parse(z.object({ name: meterBody.shape.name, countInTotals: bool, readingFrequencyHours: meterBody.shape.readingFrequencyHours, active: bool }).partial(), req.body);
  const m = await Meter.findOneAndUpdate(own(req, { _id: idParam(req) }), d, { returnDocument: 'after', runValidators: true });
  if (!m) throw notFound('Meter');
  res.json(m);
});
r.post('/meters/:id/rotate-key', adminOnly, async (req, res) => {
  const id = idParam(req);
  const k = generateIngestKey(id);
  const m = await Meter.findOneAndUpdate(own(req, { _id: id }), { ingestKeyHash: k.hash, ingestKeyPrefix: k.prefix }, { returnDocument: 'after' });
  if (!m) throw notFound('Meter');
  res.json({ ingestKey: k.key });
});
r.delete('/meters/:id', adminOnly, async (req, res) => {
  const id = idParam(req);
  const m = await Meter.findOne(own(req, { _id: id }));
  if (!m) throw notFound('Meter');
  if (await Reading.exists({ meter: id })) {
    m.active = false; await m.save();
    return res.json({ ok: true, archived: true, message: 'Meter has readings, so it was archived instead of deleted.' });
  }
  await m.deleteOne();
  res.json({ ok: true, archived: false });
});

export default r;
