import jwt from 'jsonwebtoken';
import { User } from '../models/user.js';
import config from '../config.js';
import { AppError, forbidden } from './errors.js';

export const signAccess = (user) =>
  jwt.sign({ sub: String(user._id), role: user.role, community: String(user.community) }, config.jwtSecret, { expiresIn: config.accessTtl, algorithm: 'HS256' });

/** Verifies the bearer token and loads a fresh user so deactivation/role changes apply immediately. */
export async function authenticate(req, _res, next) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) throw new AppError(401, 'Please sign in', 'unauthenticated');
  let payload;
  try { payload = jwt.verify(h.slice(7), config.jwtSecret, { algorithms: ['HS256'] }); }
  catch { throw new AppError(401, 'Your session has expired. Please sign in again.', 'token_expired'); }
  const user = await User.findById(payload.sub);
  if (!user || !user.active) throw new AppError(401, 'Account unavailable', 'unauthenticated');
  req.user = user;
  next();
}

export const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw forbidden();
  next();
};
export const staff = requireRole('manager', 'admin');
export const adminOnly = requireRole('admin');
