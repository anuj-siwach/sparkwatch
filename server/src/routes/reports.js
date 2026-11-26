import { Router } from 'express';
import { z } from 'zod';
import { Alert } from '../models/ops.js';
import { parse, date } from '../middleware/validate.js';
import { getCommunity, compare, breakdown, selectMeters, readingMatch } from '../services/analytics.js';
import { alertScope } from '../services/scope.js';
import { Reading } from '../models/readings.js';
import { Target } from '../models/ops.js';
import { targetProgress } from '../services/progress.js';

const r = Router();
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // also neutralises spreadsheet formulas

r.get('/summary', async (req, res) => {
  const q = parse(z.object({ from: date, to: date, source: z.enum(['all', 'real', 'simulated']).default('all'), format: z.enum(['json', 'csv']).default('json') })
    .refine((x) => x.from < x.to, 'Start must be before end').refine((x) => x.to - x.from <= 5 * 366 * 864e5, 'Maximum report range is 5 years'), req.query);
  const comm = await getCommunity(req.user);
  const sections = {};
  for (const u of ['electricity', 'water']) {
    const args = { utility: u, from: q.from, to: q.to, source: q.source };
    const [cmp, byBuilding, topUnits] = await Promise.all([compare(req.user, args, comm), breakdown(req.user, { ...args, groupBy: 'building' }, comm), breakdown(req.user, { ...args, groupBy: 'unit' }, comm)]);
    sections[u] = { ...cmp, byBuilding: byBuilding.items, topUnits: topUnits.items.slice(0, 5) };
  }
  const af = await alertScope(req.user);
  const alerts = await Alert.aggregate([{ $match: { ...af, occurredAt: { $gte: q.from, $lt: q.to } } }, { $group: { _id: '$type', count: { $sum: 1 } } }]);
  const allMeters = await selectMeters(req.user, {});
  const src = await Reading.aggregate([{ $match: readingMatch(comm._id, allMeters, q.from, q.to, q.source) }, { $group: { _id: '$source', count: { $sum: 1 } } }]);
  const targets = await Target.find({ community: req.user.community, endDate: { $gte: q.from }, startDate: { $lt: q.to } }).populate('building', 'name').lean();
  const targetRows = [];
  for (const t of targets.filter((x) => req.user.role !== 'resident' || !x.building).slice(0, 20)) targetRows.push({ name: t.name, utility: t.utility, building: t.building?.name || 'Whole community', reductionPercent: t.reductionPercent, ...(await targetProgress(t, comm)) });
  const report = { from: q.from, to: q.to, timezone: comm.timezone, source: q.source, generatedAt: new Date(), ...sections, alertsByType: Object.fromEntries(alerts.map((a) => [a._id, a.count])), readingsBySource: Object.fromEntries(src.map((s) => [s._id, s.count])), targets: targetRows };
  if (q.format === 'json') return res.json(report);
  const lines = [['utility', 'building', 'usage', 'unit', 'share_percent', `cost_${comm.settings.currency}`].join(',')];
  for (const u of ['electricity', 'water']) for (const b of sections[u].byBuilding) lines.push([u, b.name, b.total, sections[u].unit, b.share, b.cost].map(csvCell).join(','));
  res.type('text/csv').attachment(`sparkwatch-report-${q.from.toISOString().slice(0, 10)}_${q.to.toISOString().slice(0, 10)}.csv`).send(lines.join('\n') + '\n');
});

export default r;
