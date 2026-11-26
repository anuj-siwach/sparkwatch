import { Router } from 'express';
import { z } from 'zod';
import { Alert, Threshold, ALERT_TYPES } from '../models/ops.js';
import { Meter, Building } from '../models/structure.js';
import { staff, adminOnly } from '../middleware/auth.js';
import { AppError, notFound } from '../middleware/errors.js';
import { parse, oid, page, paged, utility, num } from '../middleware/validate.js';
import { alertScope, meterScope } from '../services/scope.js';
import { getCommunity } from '../services/analytics.js';
import { evaluateMeters } from '../services/anomaly.js';
import { runChecks } from '../services/scheduler.js';

const r = Router();

r.get('/', async (req, res) => {
  const q = parse(page.extend({ status: z.enum(['open', 'acknowledged', 'resolved']).optional(), type: z.enum(ALERT_TYPES).optional(), utility: utility.optional(), severity: z.enum(['info', 'warning', 'critical']).optional() }), req.query);
  const f = await alertScope(req.user);
  for (const k of ['status', 'type', 'utility', 'severity']) if (q[k]) f[k] = q[k];
  const [items, total, open] = await Promise.all([
    Alert.find(f).sort({ occurredAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).populate('meter', 'name serial').populate('building', 'name').lean(),
    Alert.countDocuments(f),
    Alert.countDocuments({ ...(await alertScope(req.user)), status: 'open' }),
  ]);
  res.json({ ...paged(items, total, q), open });
});

/** Re-run detection over the last 30 days for meters in scope, plus reminder checks. */
r.post('/run-checks', staff, async (req, res) => {
  const comm = await getCommunity(req.user), now = new Date();
  const meters = await Meter.find({ ...meterScope(req.user), active: true }).limit(500);
  const ev = await evaluateMeters(comm, meters, { from: new Date(now - 30 * 864e5), to: now, now });
  const checks = await runChecks(req.user.community, now);
  res.json({ metersChecked: meters.length, newAlerts: ev.alerts, ...checks });
});

r.get('/thresholds', staff, async (req, res) => {
  res.json(await Threshold.find({ community: req.user.community }).populate('building', 'name').populate('meter', 'name').lean());
});

r.put('/thresholds', adminOnly, async (req, res) => {
  const d = parse(z.object({ utility, scope: z.enum(['community', 'building', 'meter']), building: oid.nullish(), meter: oid.nullish(), dailyLimit: num.min(0.001) })
    .refine((x) => (x.scope === 'building' ? !!x.building : x.scope === 'meter' ? !!x.meter : true), 'Choose the building or meter this limit applies to'), req.body);
  const key = { community: req.user.community, utility: d.utility, scope: d.scope, building: d.scope === 'building' ? d.building : null, meter: d.scope === 'meter' ? d.meter : null };
  if (key.building && !(await Building.exists({ _id: key.building, community: req.user.community }))) throw notFound('Building');
  if (key.meter) { const m = await Meter.findOne({ _id: key.meter, community: req.user.community }); if (!m) throw notFound('Meter'); if (m.type !== d.utility) throw new AppError(400, `That meter measures ${m.type}, not ${d.utility}`, 'validation'); }
  res.json(await Threshold.findOneAndUpdate(key, { $set: { dailyLimit: d.dailyLimit } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }));
});

r.delete('/thresholds/:id', adminOnly, async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  if (!(await Threshold.findOneAndDelete({ _id: id, community: req.user.community }))) throw notFound('Limit');
  res.json({ ok: true });
});

r.patch('/:id', staff, async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  const { status } = parse(z.object({ status: z.enum(['open', 'acknowledged', 'resolved']) }), req.body);
  const a = await Alert.findOneAndUpdate({ ...(await alertScope(req.user)), _id: id }, { status, handledBy: status === 'open' ? null : req.user._id, handledAt: status === 'open' ? null : new Date() }, { returnDocument: 'after' });
  if (!a) throw notFound('Alert');
  res.json(a);
});

export default r;
