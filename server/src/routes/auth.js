import { Router } from 'express';
import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import { z } from 'zod';
import config from '../config.js';
import { withTransaction } from '../db.js';
import { User } from '../models/user.js';
import { Community } from '../models/community.js';
import { authenticate, signAccess } from '../middleware/auth.js';
import { AppError } from '../middleware/errors.js';
import { parse } from '../middleware/validate.js';

const r = Router();
const COOKIE = 'sw_refresh';
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

const password = z.string().min(8, 'Password must be at least 8 characters').max(128)
  .regex(/[A-Za-z]/, 'Password needs a letter').regex(/\d/, 'Password needs a number');
const base = { name: z.string().trim().min(2).max(80), email: z.string().trim().toLowerCase().email().max(254), password };
const joinSchema = z.object({ ...base, joinCode: z.string().trim().toUpperCase().min(4).max(20) });
const communitySchema = z.object({ ...base, communityName: z.string().trim().min(2).max(100), timezone: z.string().refine(validTz, 'Unknown timezone').default('Asia/Kolkata') });
const loginSchema = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(128) });

function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }
const publicUser = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role, community: u.community, unit: u.unit, buildings: u.buildings, theme: u.theme });

const cookieOpts = () => ({ httpOnly: true, sameSite: 'strict', secure: config.isProd, path: '/api/auth', maxAge: config.refreshDays * 864e5 });
// Non-secret hint so the SPA only tries a silent refresh when a session might exist (the real token is httpOnly).
const FLAG = 'sw_session';
const setFlag = (res) => res.cookie(FLAG, '1', { sameSite: 'strict', secure: config.isProd, path: '/', maxAge: config.refreshDays * 864e5 });
const clearCookies = (res) => { res.clearCookie(COOKIE, { path: '/api/auth' }); res.clearCookie(FLAG, { path: '/' }); };

async function startSession(res, user) {
  const token = crypto.randomBytes(48).toString('hex');
  const entry = { hash: sha(token), expiresAt: new Date(Date.now() + config.refreshDays * 864e5) };
  await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { expiresAt: { $lt: new Date() } } } }); // prune expired
  await User.updateOne({ _id: user._id }, { $push: { refreshTokens: { $each: [entry], $slice: -5 } } }); // keep newest 5
  res.cookie(COOKIE, token, cookieOpts());
  setFlag(res);
  return { accessToken: signAccess(user), user: publicUser(user) };
}

const newJoinCode = () => crypto.randomBytes(5).toString('hex').toUpperCase();

r.post('/register', async (req, res) => {
  const d = parse(joinSchema, req.body);
  const community = await Community.findOne({ joinCode: d.joinCode });
  if (!community) throw new AppError(404, 'That community code was not found', 'bad_code');
  if (await User.exists({ email: d.email })) throw new AppError(409, 'An account with this email already exists', 'duplicate');
  const user = await User.create({ community: community._id, name: d.name, email: d.email, passwordHash: await bcrypt.hash(d.password, config.bcryptRounds), role: 'resident' });
  res.status(201).json(await startSession(res, user));
});

r.post('/register-community', async (req, res) => {
  const d = parse(communitySchema, req.body);
  if (await User.exists({ email: d.email })) throw new AppError(409, 'An account with this email already exists', 'duplicate');
  const passwordHash = await bcrypt.hash(d.password, config.bcryptRounds);
  const user = await withTransaction(async (session) => {
    const [community] = await Community.create([{ name: d.communityName, timezone: d.timezone, joinCode: newJoinCode() }], { session });
    const [admin] = await User.create([{ community: community._id, name: d.name, email: d.email, passwordHash, role: 'admin' }], { session });
    return admin;
  });
  res.status(201).json(await startSession(res, user));
});

r.post('/login', async (req, res) => {
  const d = parse(loginSchema, req.body);
  const user = await User.findOne({ email: d.email }).select('+passwordHash +failedLogins +lockUntil');
  const fail = () => new AppError(401, 'Incorrect email or password', 'bad_credentials');
  if (!user) { await bcrypt.compare(d.password, '$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi'); throw fail(); }
  if (user.lockUntil && user.lockUntil > new Date()) throw new AppError(423, 'Too many failed attempts. Try again in a few minutes.', 'locked');
  if (!user.active || !(await bcrypt.compare(d.password, user.passwordHash))) {
    const n = (user.failedLogins || 0) + 1;
    await User.updateOne({ _id: user._id }, n >= 5 ? { failedLogins: 0, lockUntil: new Date(Date.now() + 15 * 60e3) } : { failedLogins: n });
    throw fail();
  }
  if (user.failedLogins || user.lockUntil) await User.updateOne({ _id: user._id }, { failedLogins: 0, $unset: { lockUntil: 1 } });
  res.json(await startSession(res, user));
});

r.post('/refresh', async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (!token) throw new AppError(401, 'Please sign in', 'unauthenticated');
  const user = await User.findOne({ 'refreshTokens.hash': sha(token), active: true }).select('+refreshTokens');
  const entry = user?.refreshTokens.find((t) => t.hash === sha(token));
  if (!user || !entry || entry.expiresAt < new Date()) { clearCookies(res); throw new AppError(401, 'Session expired. Please sign in again.', 'unauthenticated'); }
  await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { hash: entry.hash } } }); // rotate
  res.json(await startSession(res, user));
});

r.post('/logout', async (req, res) => {
  const token = req.cookies?.[COOKIE];
  if (token) await User.updateOne({ 'refreshTokens.hash': sha(token) }, { $pull: { refreshTokens: { hash: sha(token) } } });
  clearCookies(res);
  res.json({ ok: true });
});

r.get('/me', authenticate, (req, res) => res.json({ user: publicUser(req.user) }));

r.patch('/me', authenticate, async (req, res) => {
  const d = parse(z.object({ name: z.string().trim().min(2).max(80).optional(), theme: z.enum(['light', 'dark', 'system']).optional() }), req.body);
  Object.assign(req.user, d);
  await req.user.save();
  res.json({ user: publicUser(req.user) });
});

r.post('/change-password', authenticate, async (req, res) => {
  const d = parse(z.object({ current: z.string().max(128), next: password }), req.body);
  const u = await User.findById(req.user._id).select('+passwordHash');
  if (!(await bcrypt.compare(d.current, u.passwordHash))) throw new AppError(400, 'Current password is incorrect', 'bad_credentials');
  u.passwordHash = await bcrypt.hash(d.next, config.bcryptRounds);
  u.refreshTokens = []; // sign out other sessions
  await u.save();
  res.json({ ok: true });
});

export default r;
