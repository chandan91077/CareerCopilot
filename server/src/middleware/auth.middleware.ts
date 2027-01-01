import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import { User } from '../models/User';

// Never trust an email or a client-provided role for ownership.
export const accessKey = process.env.JWT_SECRET || randomBytes(32).toString('hex');
export const refreshKey = process.env.JWT_REFRESH_SECRET || accessKey;
export const isOwner = (id: unknown) => !!process.env.ADMIN_OWNER_ID?.trim() &&
  String(id) === process.env.ADMIN_OWNER_ID.trim().toLowerCase();

export function accountAccess(user: Pick<InstanceType<typeof User>, '_id' | 'role' | 'plan' | 'planOverride'>) {
  return {
    role: isOwner(user._id) ? 'admin' as const : user.role,
    plan: user.planOverride ?? user.plan,
  };
}

export interface AuthRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: 'user' | 'admin';
    plan: 'free' | 'basic' | 'premium';
    planOverride?: 'free' | 'basic' | 'premium' | null;
  };
}

export async function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return res.status(401).json({ message: 'Sign in to continue.' });
  let decoded: jwt.JwtPayload;
  try {
    const payload = jwt.verify(token, accessKey, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || payload.kind === 'refresh' ||
        typeof payload.id !== 'string' || !/^[a-f\d]{24}$/i.test(payload.id)) throw new Error();
    decoded = payload;
  } catch {
    return res.status(401).json({ message: 'Invalid or expired session. Sign in again.' });
  }
  try {
    const account = await User.findById(decoded.id)
      .select('email role plan planOverride suspended archived sessionVersion').lean();
    if (!account) return res.status(401).json({ message: 'Account unavailable.' });
    if (account.suspended || account.archived) return res.status(403).json({ message: 'Account suspended. Contact support.' });
    if ((decoded.version ?? 0) !== (account.sessionVersion ?? 0)) {
      return res.status(401).json({ message: 'Your access changed. Sign in again.' });
    }
    req.user = { id: String(account._id), email: account.email, ...accountAccess(account), planOverride: account.planOverride };
  } catch {
    return res.status(503).json({ message: 'Cannot verify account access. Please try again.' });
  }
  next();
}

export function adminMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') return res.status(403).json({ message: 'Administrator access required.' });
  res.set('Cache-Control', 'no-store');
  next();
}
