import { Router } from 'express';
import { z } from 'zod';
import { Target } from '../models/ops.js';
import { Building } from '../models/structure.js';
import { staff } from '../middleware/auth.js';
import { AppError, notFound, forbidden } from '../middleware/errors.js';
import { parse, oid, date, utility, num } from '../middleware/validate.js';
import { getCommunity, selectMeters, sumUsage } from '../services/analytics.js';
import { targetProgress } from '../services/progress.js';
import { canSeeBuilding } from '../services/scope.js';

const r = Router();

r.get('/', async (req, res) => {
  const comm = await getCommunity(req.user);
  const f = { community: req.user.community };
  if (req.user.role === 'resident') {
    const { Unit } = await import('../models/structure.js');
    const unit = req.user.unit && (await Unit.findById(req.user.unit).select('building').lean());
    f.$or = [{ building: null }, ...(unit ? [{ building: unit.building }] : [])];
  } else if (req.user.role === 'manager' && req.user.buildings?.length) f.$or = [{ building: null }, { building: { $in: req.user.buildings } }];
  const targets = await Target.find(f).sort({ endDate: -1 }).limit(100).populate('building', 'name').lean();
  res.json({ items: await Promise.all(targets.map(async (t) => ({ ...t, progress: await targetProgress(t, comm) }))) });
});

r.post('/', staff, async (req, res) => {
  const d = parse(z.object({
    name: z.string().trim().min(2).max(100), utility, building: oid.nullish(), startDate: date, endDate: date,
    reductionPercent: num.min(1).max(90), baseline: num.min(0.001).optional(),
  }).refine((x) => x.startDate < x.endDate, 'Start must be before end'), req.body);
  if (d.building) {
    if (!(await Building.exists({ _id: d.building, community: req.user.community }))) throw notFound('Building');
    if (!canSeeBuilding(req.user, d.building)) throw forbidden('You can only set targets for your assigned buildings');
  } else if (req.user.role === 'manager' && req.user.buildings?.length) throw forbidden('Choose one of your assigned buildings');
  const comm = await getCommunity(req.user);
  let baseline = d.baseline, baselineSource = 'manual';
  if (!baseline) {
    const span = d.endDate - d.startDate;
    const meters = await selectMeters(req.user, { utility: d.utility, building: d.building || undefined });
    const prev = await sumUsage(comm, meters, new Date(d.startDate - span), d.startDate, 'all');
    if (prev.total <= 0) throw new AppError(422, 'There is no usage data for the period before this target, so a baseline cannot be calculated. Enter a baseline manually.', 'no_baseline');
    baseline = Math.round(prev.total * 100) / 100; baselineSource = 'previous_period';
  }
  const t = await Target.create({ community: req.user.community, name: d.name, utility: d.utility, building: d.building || null, startDate: d.startDate, endDate: d.endDate, reductionPercent: d.reductionPercent, baseline, baselineSource, createdBy: req.user._id });
  res.status(201).json({ ...t.toObject(), progress: await targetProgress(t.toObject(), comm) });
});

r.delete('/:id', staff, async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  const t = await Target.findOne({ _id: id, community: req.user.community });
  if (!t) throw notFound('Target');
  if (t.building ? !canSeeBuilding(req.user, t.building) : req.user.role === 'manager' && req.user.buildings?.length) throw forbidden();
  await t.deleteOne();
  res.json({ ok: true });
});

export default r;
