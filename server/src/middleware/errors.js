import { ZodError } from 'zod';
import config from '../config.js';

export class AppError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
export const notFound = (what = 'Resource') => new AppError(404, `${what} not found`, 'not_found');
export const forbidden = (msg = 'You do not have permission to do that') => new AppError(403, msg, 'forbidden');

export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err instanceof ZodError) {
    const issues = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    return res.status(400).json({ error: `Invalid input: ${issues[0]?.path ? issues[0].path + ' - ' : ''}${issues[0]?.message}`, code: 'validation', issues });
  }
  if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier or value', code: 'validation' });
  if (err.name === 'ValidationError') return res.status(400).json({ error: Object.values(err.errors)[0]?.message || 'Invalid input', code: 'validation' });
  if (err.code === 11000) return res.status(409).json({ error: 'A record with these details already exists', code: 'duplicate' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large', code: 'too_large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body', code: 'validation' });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large (max 5 MB)', code: 'too_large' });
  if (err.name === 'MongoServerSelectionError' || err.name === 'MongoNetworkError') return res.status(503).json({ error: 'Database unavailable. Please try again shortly.', code: 'db_unavailable' });
  console.error(`[error] ${req.method} ${req.path}:`, config.isProd ? err.message : err.stack);
  res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal' });
}
