import config from './config.js';
import { connect, disconnect } from './db.js';
import { createApp } from './app.js';
import { startScheduler } from './services/scheduler.js';

try { await connect(); } catch (e) {
  console.error(`[server] Cannot connect to MongoDB (${e.name}). Check MONGODB_URI and that the database is running.`);
  process.exit(1);
}
const app = await createApp();
const server = app.listen(config.port, () => console.log(`[server] SparkWatch API listening on :${config.port} (${config.isProd ? 'production' : 'development'})`));
const stop = startScheduler();
const shutdown = async () => { stop(); server.close(); await disconnect(); process.exit(0); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e?.message || e));
