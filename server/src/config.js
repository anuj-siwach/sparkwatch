try { process.loadEnvFile(); } catch { /* no .env file: use process env */ }
import crypto from 'node:crypto';

const e = process.env;
const isProd = e.NODE_ENV === 'production';
const isTest = e.NODE_ENV === 'test';

let jwtSecret = e.JWT_SECRET;
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET is required in production');
  jwtSecret = crypto.randomBytes(32).toString('hex');
  if (!isTest) console.warn('[config] JWT_SECRET not set: using an ephemeral dev secret (sessions reset on restart).');
}
if (isProd && jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

export default {
  isProd,
  isTest,
  port: Number(e.PORT) || 4000,
  mongoUri: e.MONGODB_URI || `mongodb://127.0.0.1:27017/${isTest ? 'sparkwatch_test' : 'sparkwatch'}?directConnection=true`,
  jwtSecret,
  accessTtl: e.ACCESS_TOKEN_TTL || '15m',
  refreshDays: Number(e.REFRESH_TOKEN_DAYS) || 7,
  clientOrigin: e.CLIENT_ORIGIN || 'http://localhost:5173',
  allowNoTx: e.ALLOW_NO_TRANSACTIONS ? e.ALLOW_NO_TRANSACTIONS === 'true' : !isProd,
  schedulerMinutes: Number(e.SCHEDULER_MINUTES) || 15,
  bcryptRounds: isTest ? 4 : 12,
  alertLookbackDays: 30,
};
