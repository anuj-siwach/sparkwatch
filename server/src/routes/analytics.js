import { Router } from 'express';
import { z } from 'zod';
import { parse, oid, date, utility } from '../middleware/validate.js';
import { usageSeries, compare, breakdown, getCommunity, startOfMonth, selectMeters, readingMatch } from '../services/analytics.js';
import { Alert } from '../models/ops.js';
import { alertScope } from '../services/scope.js';
import { Reading } from '../models/readings.js';

const r = Router();
const filters = { utility, building: oid.optional(), floor: oid.optional(), unit: oid.optional(), meter: oid.optional(), source: z.enum(['all', 'real', 'simulated']).default('all') };

r.get('/usage', async (req, res) => {
  const q = parse(z.object({ ...filters, period: z.enum(['hourly', 'daily', 'weekly', 'monthly', 'yearly']), from: date.optional(), to: date.optional() }), req.query);
  res.json(await usageSeries(req.user, q));
});

r.get('/compare', async (req, res) => {
  const q = parse(z.object({ ...filters, from: date, to: date, prevFrom: date.optional(), prevTo: date.optional() }).refine((x) => x.from < x.to, 'Start must be before end'), req.query);
  res.json(await compare(req.user, q));
});

r.get('/breakdown', async (req, res) => {
  const q = parse(z.object({ ...filters, groupBy: z.enum(['building', 'floor', 'unit', 'meter']).default('building'), from: date, to: date }).refine((x) => x.from < x.to, 'Start must be before end'), req.query);
  res.json(await breakdown(req.user, q));
});

/** Dashboard: month to date vs the same elapsed time last month, for both utilities, plus open alerts. */
r.get('/overview', async (req, res) => {
  const source = parse(z.object({ source: filters.source }), req.query).source;
  const comm = await getCommunity(req.user), now = new Date(), tz = comm.timezone;
  const from = startOfMonth(now, tz), prevFrom = startOfMonth(now, tz, -1);
  const prevTo = new Date(prevFrom.getTime() + (now - from));
  const [electricity, water, meters] = await Promise.all([
    compare(req.user, { utility: 'electricity', from, to: now, prevFrom, prevTo, source }, comm),
    compare(req.user, { utility: 'water', from, to: now, prevFrom, prevTo, source }, comm),
    selectMeters(req.user, {}),
  ]);
  const openAlerts = await Alert.countDocuments({ ...(await alertScope(req.user)), status: 'open' });
  const src = meters.length ? await Reading.aggregate([{ $match: readingMatch(comm._id, meters, from, now, 'all') }, { $group: { _id: '$source', n: { $sum: 1 } } }]) : [];
  const simulated = src.filter((x) => x._id === 'simulated').reduce((s, x) => s + x.n, 0);
  res.json({ electricity, water, openAlerts, meterCount: meters.length, monthStart: from, timezone: tz, readings: { simulated, real: src.reduce((s, x) => s + x.n, 0) - simulated } });
});

export default r;
