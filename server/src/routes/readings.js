import { Router } from 'express';
import multer from 'multer';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { Reading, ImportBatch, SOURCES } from '../models/readings.js';
import { Meter } from '../models/structure.js';
import { Community } from '../models/community.js';
import { staff } from '../middleware/auth.js';
import { AppError, notFound } from '../middleware/errors.js';
import { parse, oid, date, page, paged } from '../middleware/validate.js';
import { meterScope, readingScope, scopedMeter } from '../services/scope.js';
import { normalizeReading, writeReadings, afterIngest } from '../services/ingest.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const MAX_ROWS = 50_000;

r.get('/template.csv', (_req, res) => {
  res.type('text/csv').attachment('sparkwatch-readings-template.csv')
    .send('meter,timestamp,value\nMTR-ABC123,2026-11-25T08:00,0.42\nMTR-ABC123,2026-11-25T09:00,0.55\n');
});

r.post('/', async (req, res) => {
  const d = parse(z.object({ meter: oid, timestamp: z.union([z.string(), z.number()]).optional(), value: z.union([z.string(), z.number()]), note: z.string().trim().max(200).optional() }), req.body);
  const meter = await scopedMeter(req.user, d.meter);
  if (!meter || !meter.active) throw notFound('Meter');
  const community = await Community.findById(req.user.community);
  const n = normalizeReading({ timestamp: d.timestamp ?? new Date(), value: d.value }, meter, community.timezone);
  if (n.error) throw new AppError(400, n.error, 'validation');
  const { inserted } = await writeReadings([n.doc], { community: meter.community, source: 'manual', createdBy: req.user._id, ...(d.note ? { note: d.note } : {}) });
  if (!inserted) throw new AppError(409, 'A reading already exists for this meter at that time.', 'duplicate');
  await afterIngest(community, [meter], [n.doc]);
  res.status(201).json({ ok: true, ts: n.doc.ts, value: n.doc.value, unit: n.doc.unit });
});

r.get('/', async (req, res) => {
  const q = parse(page.extend({ meter: oid.optional(), from: date.optional(), to: date.optional(), source: z.enum(SOURCES).optional() }), req.query);
  const f = await readingScope(req.user);
  if (q.meter) { if (f.meter && !f.meter.$in.some((m) => String(m) === q.meter)) return res.json(paged([], 0, q)); f.meter = q.meter; }
  if (q.source) f.source = q.source;
  if (q.from || q.to) f.ts = { ...(q.from && { $gte: q.from }), ...(q.to && { $lt: q.to }) };
  const [items, total] = await Promise.all([
    Reading.find(f).sort({ ts: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).populate('meter', 'name serial type').lean(),
    Reading.countDocuments(f),
  ]);
  res.json(paged(items, total, q));
});

r.delete('/:id', staff, async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  const f = await readingScope(req.user);
  const del = await Reading.findOneAndDelete({ ...f, _id: id });
  if (!del) throw notFound('Reading');
  res.json({ ok: true });
});

r.post('/import', staff, upload.single('file'), async (req, res) => {
  if (!req.file) throw new AppError(400, 'Choose a CSV file to upload', 'validation');
  if (!/\.csv$/i.test(req.file.originalname) && !/csv|text\/plain|excel/.test(req.file.mimetype)) throw new AppError(400, 'Only .csv files are supported', 'validation');
  const defaultMeter = req.body?.meter ? parse(z.object({ meter: oid }), req.body).meter : null;
  let rows;
  try {
    rows = parseCsv(req.file.buffer, { columns: (h) => h.map((x) => String(x).trim().toLowerCase()), skip_empty_lines: true, trim: true, bom: true, relax_column_count: false });
  } catch (e) { throw new AppError(400, `This file could not be read as CSV: ${String(e.message).slice(0, 120)}`, 'bad_csv'); }
  if (!rows.length) throw new AppError(400, 'The CSV has no data rows', 'bad_csv');
  if (rows.length > MAX_ROWS) throw new AppError(413, `Too many rows (max ${MAX_ROWS} per file). Split the file.`, 'too_large');
  const cols = Object.keys(rows[0]);
  if (!cols.includes('timestamp') || !cols.includes('value') || (!cols.includes('meter') && !defaultMeter)) throw new AppError(400, 'Required columns: meter, timestamp, value (or choose a meter and use timestamp, value)', 'bad_csv');

  const community = await Community.findById(req.user.community);
  const scope = { ...meterScope(req.user), active: true };
  const meters = await Meter.find(defaultMeter ? { ...scope, _id: defaultMeter } : { ...scope, serial: { $in: [...new Set(rows.map((x) => String(x.meter || '').trim().toUpperCase()))].slice(0, 5000) } });
  if (defaultMeter && !meters.length) throw notFound('Meter');
  const bySerial = new Map(meters.map((m) => [m.serial, m]));

  const batch = await ImportBatch.create({ community: community._id, source: 'csv', filename: req.file.originalname.slice(0, 200), createdBy: req.user._id });
  const docs = [], errs = [];
  let invalid = 0;
  rows.forEach((row, i) => {
    const meter = defaultMeter ? meters[0] : bySerial.get(String(row.meter || '').trim().toUpperCase());
    const n = meter ? normalizeReading(row, meter, community.timezone) : { error: `Unknown meter "${String(row.meter || '').slice(0, 30)}"` };
    if (n.error) { invalid++; if (errs.length < 100) errs.push({ row: i + 2, message: n.error }); } else docs.push(n.doc);
  });
  try {
    const { inserted, duplicates } = await writeReadings(docs, { community: community._id, source: 'csv', batch: batch._id, createdBy: req.user._id });
    const ev = await afterIngest(community, meters, docs);
    batch.counts = { received: rows.length, inserted, duplicates, invalid };
    batch.rowErrors = errs; batch.status = 'completed';
    await batch.save();
    res.status(201).json({ batch, alertsCreated: ev.alerts });
  } catch (e) { batch.status = 'failed'; await batch.save(); throw e; }
});

r.get('/imports', staff, async (req, res) => {
  const q = parse(page, req.query);
  const f = { community: req.user.community };
  const [items, total] = await Promise.all([
    ImportBatch.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).populate('createdBy', 'name').lean(),
    ImportBatch.countDocuments(f),
  ]);
  res.json(paged(items, total, q));
});

export default r;
