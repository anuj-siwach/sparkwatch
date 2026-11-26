import { Router } from 'express';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Meter, hashKey } from '../models/structure.js';
import { Community } from '../models/community.js';
import { AppError } from '../middleware/errors.js';
import { normalizeReading, writeReadings, afterIngest } from '../services/ingest.js';

const r = Router();
const MAX = 500;

/** IoT/gateway ingestion. Auth: header `X-Meter-Key: <meterId>.<secret>` (issued per meter by an admin). */
r.post('/iot', async (req, res) => {
  const raw = String(req.get('x-meter-key') || '');
  const [id, secret] = raw.split('.');
  const bad = new AppError(401, 'Invalid or missing meter key', 'bad_key');
  if (!id || !secret || !mongoose.isValidObjectId(id)) throw bad;
  const meter = await Meter.findOne({ _id: id, active: true }).select('+ingestKeyHash');
  const want = Buffer.from(meter?.ingestKeyHash || '0'.repeat(64)), got = Buffer.from(hashKey(secret));
  if (!meter || want.length !== got.length || !crypto.timingSafeEqual(want, got)) throw bad;

  const rows = Array.isArray(req.body?.readings) ? req.body.readings : req.body?.timestamp !== undefined ? [req.body] : null;
  if (!rows?.length) throw new AppError(400, 'Send {"readings":[{"timestamp","value"}]} or a single {"timestamp","value"}', 'validation');
  if (rows.length > MAX) throw new AppError(413, `At most ${MAX} readings per request`, 'too_large');

  const community = await Community.findById(meter.community);
  const docs = [], errors = [];
  rows.forEach((row, i) => {
    const n = normalizeReading(row, meter, community.timezone);
    if (n.error) errors.push({ index: i, message: n.error }); else docs.push(n.doc);
  });
  const { inserted, duplicates } = await writeReadings(docs, { community: meter.community, source: 'iot' });
  if (inserted) await afterIngest(community, [meter], docs);
  res.status(errors.length && !docs.length ? 422 : 200).json({ received: rows.length, inserted, duplicates, invalid: errors.length, errors: errors.slice(0, 20) });
});

export default r;
