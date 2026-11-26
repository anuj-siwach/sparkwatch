import mongoose from 'mongoose';
import config from './config.js';

export async function connect(uri = config.mongoUri) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
}

export const disconnect = () => mongoose.disconnect();
export const dbReady = () => mongoose.connection.readyState === 1;

/** Run fn(session) atomically. Falls back to non-transactional only when explicitly allowed (standalone dev DB). */
export async function withTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let out;
    await session.withTransaction(async () => { out = await fn(session); });
    return out;
  } catch (err) {
    const noRs = err.code === 20 || /replica set|Transaction numbers/i.test(err.message || '');
    if (noRs && config.allowNoTx) {
      console.warn('[db] Transactions unavailable (standalone MongoDB): running without a transaction.');
      return fn(null);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}
