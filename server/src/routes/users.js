import { Router } from 'express';
import { z } from 'zod';
import { User, ROLES } from '../models/user.js';
import { Unit, Building } from '../models/structure.js';
import { AppError, notFound } from '../middleware/errors.js';
import { parse, oid, page, paged, bool } from '../middleware/validate.js';

const r = Router(); // mounted behind adminOnly

r.get('/', async (req, res) => {
  const q = parse(page, req.query);
  const f = { community: req.user.community };
  const [items, total] = await Promise.all([
    User.find(f).select('name email role unit buildings active createdAt').populate('unit', 'name').sort('name').skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    User.countDocuments(f),
  ]);
  res.json(paged(items, total, q));
});

r.patch('/:id', async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  const d = parse(z.object({ role: z.enum(ROLES), unit: oid.nullable(), buildings: z.array(oid).max(200), active: bool }).partial(), req.body);
  const user = await User.findOne({ _id: id, community: req.user.community });
  if (!user) throw notFound('User');
  const demoting = (d.role && d.role !== 'admin') || d.active === false;
  if (user.role === 'admin' && demoting) {
    if (String(user._id) === String(req.user._id)) throw new AppError(400, 'You cannot remove your own admin access or deactivate yourself', 'self_change');
    if ((await User.countDocuments({ community: user.community, role: 'admin', active: true })) < 2) throw new AppError(400, 'At least one active admin is required', 'last_admin');
  }
  if (d.unit && !(await Unit.exists({ _id: d.unit, community: user.community }))) throw notFound('Unit');
  if (d.buildings?.length && (await Building.countDocuments({ _id: { $in: d.buildings }, community: user.community })) !== new Set(d.buildings).size) throw notFound('Building');
  Object.assign(user, d);
  if (d.active === false) user.refreshTokens = [];
  await user.save();
  res.json({ id: user._id, role: user.role, unit: user.unit, buildings: user.buildings, active: user.active });
});

export default r;
