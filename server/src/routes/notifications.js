import { Router } from 'express';
import { z } from 'zod';
import { Notification } from '../models/ops.js';
import { notFound } from '../middleware/errors.js';
import { parse, oid, page, paged, bool } from '../middleware/validate.js';

const r = Router();
const mine = (req) => ({ user: req.user._id });

r.get('/', async (req, res) => {
  const q = parse(page.extend({ unread: bool.optional(), kind: z.enum(['alert', 'reminder', 'target', 'challenge', 'system']).optional() }), req.query);
  const f = mine(req);
  if (q.unread) f.readAt = null;
  if (q.kind) f.kind = q.kind;
  const [items, total, unread] = await Promise.all([
    Notification.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Notification.countDocuments(f),
    Notification.countDocuments({ ...mine(req), readAt: null }),
  ]);
  res.json({ ...paged(items, total, q), unread });
});

r.get('/unread-count', async (req, res) => res.json({ unread: await Notification.countDocuments({ ...mine(req), readAt: null }) }));

r.post('/read-all', async (req, res) => {
  const out = await Notification.updateMany({ ...mine(req), readAt: null }, { readAt: new Date() });
  res.json({ updated: out.modifiedCount });
});

r.patch('/:id/read', async (req, res) => {
  const { id } = parse(z.object({ id: oid }), req.params);
  const n = await Notification.findOneAndUpdate({ ...mine(req), _id: id }, { readAt: new Date() }, { returnDocument: 'after' });
  if (!n) throw notFound('Notification');
  res.json(n);
});

export default r;
