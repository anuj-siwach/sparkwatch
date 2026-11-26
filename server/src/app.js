import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import config from './config.js';
import { dbReady } from './db.js';
import { authenticate, staff, adminOnly } from './middleware/auth.js';
import { errorHandler, AppError } from './middleware/errors.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function cookies(req, _res, next) {
  req.cookies = Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split(/=(.*)/s).slice(0, 2)).filter(([k]) => k).map(([k, v]) => [k, decodeURIComponent(v || '')]));
  next();
}

export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.isProd ? 1 : false);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], fontSrc: ["'self'", 'data:'] } } }));
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookies);

  const limit = (windowMs, max) => rateLimit({ windowMs, max: config.isTest ? 10_000 : max, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down and try again shortly.', code: 'rate_limited' } });
  app.get('/api/health', (_req, res) => res.status(dbReady() ? 200 : 503).json({ status: dbReady() ? 'ok' : 'degraded', db: dbReady() }));
  app.use('/api', limit(60_000, 600));
  app.use('/api/auth/login', limit(15 * 60_000, 30));
  app.use('/api/auth/register', limit(60 * 60_000, 30));
  app.use('/api/auth/register-community', limit(60 * 60_000, 20));
  app.use('/api/ingest', limit(60_000, 300));

  const load = async (p) => (await import(p)).default;
  app.use('/api/auth', await load('./routes/auth.js'));
  app.use('/api/ingest', await load('./routes/ingest.js')); // device-key auth, not JWT
  const api = express.Router();
  api.use(authenticate);
  api.use('/settings', await load('./routes/settings.js'));
  api.use('/structure', await load('./routes/structure.js'));
  api.use('/users', adminOnly, await load('./routes/users.js'));
  api.use('/readings', await load('./routes/readings.js'));
  api.use('/simulator', staff, await load('./routes/simulator.js'));
  api.use('/analytics', await load('./routes/analytics.js'));
  api.use('/alerts', await load('./routes/alerts.js'));
  api.use('/notifications', await load('./routes/notifications.js'));
  api.use('/targets', await load('./routes/targets.js'));
  api.use('/challenges', await load('./routes/challenges.js'));
  api.use('/reports', await load('./routes/reports.js'));
  app.use('/api', api);
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'Endpoint not found', 'not_found')));

  const dist = path.resolve(here, '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
