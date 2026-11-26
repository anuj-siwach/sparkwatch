import { Router } from 'express';
import { z } from 'zod';
import { Challenge } from '../models/ops.js';
import { staff } from '../middleware/auth.js';
import { notFound, forbidden } from '../middleware/errors.js';
import { parse, oid, date, utility } from '../middleware/validate.js';
import { standings } from '../services/challenges.js';

const r = Router();

r.get('/', async (req, res) => {
  const list = await Challenge.find({ community: req.user.community }).sort({ endDate: -1 }).limit(50).lean();
  res.json({ items: await Promise.all(list.map(async (c) => ({ ...c, standings: await standings(c) }))) });
});

r.post('/', staff, async (req, res) => {
  if (req.user.role === 'manager' && req.user.buildings?.length) throw forbidden('Challenges compare across buildings, so they are created by admins or unrestricted managers');
  const d = parse(z.object({
    title: z.string().trim().min(2).max(100), description: z.string().trim().max(300).optional(), utility, groupBy: z.enum(['building', 'floor']),
    startDate: date, endDate: date,
  }).refine((x) => x.startDate < x.endDate, 'Start must be before end').refine((x) => x.endDate - x.startDate >= 864e5, 'A challenge must last at least one day'), req.body);
  const c = await Challenge.create({ ...d, community: req.user.community, createdBy: req.user._id });
  res.status(201).json({ ...c.toObject(), standings: await standings(c.toObject()) });
});

r.delete('/:id', staff, async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  if (!(await Challenge.findOneAndDelete({ _id: id, community: req.user.community }))) throw notFound('Challenge');
  res.json({ ok: true });
});

export default r;
