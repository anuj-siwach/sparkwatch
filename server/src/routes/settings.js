import { Router } from 'express';
import { z } from 'zod';
import crypto from 'node:crypto';
import { Community } from '../models/community.js';
import { adminOnly } from '../middleware/auth.js';
import { parse, num } from '../middleware/validate.js';

const r = Router();

const tariff = z.object({
  fixedCharge: num.min(0).default(0),
  slabs: z.array(z.object({ upTo: num.min(0).nullable(), rate: num.min(0) })).min(1).max(8),
}).superRefine((t, ctx) => {
  t.slabs.forEach((s, i) => {
    const last = i === t.slabs.length - 1;
    if (last && s.upTo !== null) ctx.addIssue({ code: 'custom', message: 'The last slab must have no upper limit', path: ['slabs', i] });
    if (!last && (s.upTo === null || (i > 0 && s.upTo <= t.slabs[i - 1].upTo))) ctx.addIssue({ code: 'custom', message: 'Slab limits must increase', path: ['slabs', i] });
  });
});
const tz = z.string().refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Unknown timezone');

const view = (c, admin) => ({ id: c._id, name: c.name, timezone: c.timezone, settings: c.settings, ...(admin ? { joinCode: c.joinCode } : {}) });

r.get('/', async (req, res) => {
  res.json(view(await Community.findById(req.user.community).lean(), req.user.role === 'admin'));
});

r.put('/', adminOnly, async (req, res) => {
  const d = parse(z.object({
    name: z.string().trim().min(2).max(100), timezone: tz, currency: z.string().length(3).toUpperCase(), carbonKgPerKwh: num.min(0),
    electricityTariff: tariff, waterTariff: tariff,
    nightStartHour: num.int().min(0).max(23), nightEndHour: num.int().min(1).max(24), nightRatio: num.min(0.1).max(5),
    leakMinPerHour: num.min(0), spikeSigma: num.min(2).max(20),
  }).partial().refine((x) => x.nightStartHour === undefined || x.nightEndHour === undefined || x.nightStartHour < x.nightEndHour, 'Night window start must be before its end'), req.body);
  const set = {};
  const map = { name: 'name', timezone: 'timezone', currency: 'settings.currency', carbonKgPerKwh: 'settings.carbonKgPerKwh', electricityTariff: 'settings.tariffs.electricity', waterTariff: 'settings.tariffs.water', nightStartHour: 'settings.nightStartHour', nightEndHour: 'settings.nightEndHour', nightRatio: 'settings.nightRatio', leakMinPerHour: 'settings.leakMinPerHour', spikeSigma: 'settings.spikeSigma' };
  for (const [k, path] of Object.entries(map)) if (d[k] !== undefined) set[path] = d[k];
  const c = await Community.findByIdAndUpdate(req.user.community, { $set: set }, { returnDocument: 'after', runValidators: true }).lean();
  res.json(view(c, true));
});

r.post('/rotate-join-code', adminOnly, async (req, res) => {
  const c = await Community.findByIdAndUpdate(req.user.community, { joinCode: crypto.randomBytes(5).toString('hex').toUpperCase() }, { returnDocument: 'after' }).lean();
  res.json({ joinCode: c.joinCode });
});

export default r;
