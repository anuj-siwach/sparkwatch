import { Router } from 'express';
import { z } from 'zod';
import { Meter } from '../models/structure.js';
import { Community } from '../models/community.js';
import { AppError } from '../middleware/errors.js';
import { parse, oid, date, bool } from '../middleware/validate.js';
import { meterScope } from '../services/scope.js';
import { simulate } from '../services/simulator.js';

const r = Router(); // mounted behind `staff`

/**
 * Synthetic data for demos/testing. Always stored with source "simulated".
 * Without from/to it fills the last 24 hours up to now (idempotent: existing readings are skipped).
 */
r.post('/run', async (req, res) => {
  const d = parse(z.object({
    meterIds: z.array(oid).max(200).optional(), building: oid.optional(),
    from: date.optional(), to: date.optional(),
    intervalMinutes: z.coerce.number().refine((v) => [15, 30, 60].includes(v), 'Interval must be 15, 30 or 60').default(60),
    anomalies: bool.default(false), seed: z.coerce.number().int().min(0).max(1e6).default(1),
  }), req.body);
  const now = new Date();
  const to = d.to ? new Date(Math.min(d.to, now)) : now;
  const from = d.from ?? new Date(to.getTime() - 24 * 3600e3);
  if (from >= to) throw new AppError(400, 'Start must be before end (and not in the future)', 'validation');
  if (to - from > 366 * 864e5) throw new AppError(400, 'Maximum range is 366 days', 'validation');
  const f = { ...meterScope(req.user), active: true };
  if (d.meterIds?.length) f._id = { $in: d.meterIds };
  if (d.building) f.building = d.building;
  const meters = await Meter.find(f).limit(200);
  if (!meters.length) throw new AppError(404, 'No meters matched. Add meters in Setup first.', 'not_found');
  const community = await Community.findById(req.user.community);
  try {
    const out = await simulate({ community, meters, from, to, intervalMinutes: d.intervalMinutes, anomalies: d.anomalies, seed: d.seed, userId: req.user._id });
    res.status(201).json({ batch: out.batch, alertsCreated: out.alertsCreated });
  } catch (e) { if (e.expose) throw new AppError(e.status, e.message, 'too_large'); throw e; }
});

export default r;
