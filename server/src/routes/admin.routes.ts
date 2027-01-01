import { Router, Response } from 'express';
import { authMiddleware, adminMiddleware, AuthRequest, isOwner, accountAccess } from '../middleware/auth.middleware';
import { User, Interview, Payment, AdminLog, PromptConfig } from '../models';
import ScreenShareSession from '../models/ScreenShareSession';
import { endPreviousCalls } from '../socket/screenShare.socket';
import { DEFAULT_PROMPTS } from '../services/openai.service';

const router = Router();
router.use(authMiddleware, adminMiddleware);

function ownerOnly(req: AuthRequest, res: Response, next: () => void) {
  if (!isOwner(req.user?.id)) return res.status(403).json({ message: 'Only the workspace owner can do that.' });
  next();
}

async function audit(req: AuthRequest, action: string, targetId: string, details: string) {
  try {
    await AdminLog.create({ admin: req.user!.id, adminEmail: req.user!.email, action, targetId, details });
    return true;
  } catch {
    console.error('[admin] Could not write activity log', action, targetId);
    return false;
  }
}

router.get('/session', (req: AuthRequest, res) => {
  const { id, email } = req.user!;
  res.json({ id, email, owner: isOwner(id) });
});

router.get('/analytics', async (_req, res) => {
  try {
    const now = new Date();
    const month = (i: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    const [plans, registrations, interviews, payments] = await Promise.all([
      User.aggregate([
        { $group: { _id: { $ifNull: ['$planOverride', '$plan'] }, count: { $sum: 1 },
          suspended: { $sum: { $cond: ['$suspended', 1, 0] } } } },
      ]),
      User.aggregate([
        { $match: { createdAt: { $gte: month(-5), $lt: month(1) } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, count: { $sum: 1 } } },
      ]),
      Interview.countDocuments({ createdAt: { $gte: month(0), $lt: month(1) } }),
      Payment.aggregate([
        { $match: { status: 'succeeded', transactionId: { $not: /^txn_mock_/ } } },
        { $group: { _id: '$currency', amount: { $sum: '$amount' } } },
      ]),
    ]);
    const months = Array.from({ length: 6 }, (_, i) => {
      const date = month(i - 5).toISOString().slice(0, 7);
      return { date, count: registrations.find(row => row._id === date)?.count || 0 };
    });
    res.json({ plans, months, interviews, payments });
  } catch { res.status(503).json({ message: 'Could not load workspace totals.' }); }
});

// Only expose fields used by the directory, never authentication material.
const fields = 'email role plan planOverride isVerified suspended createdAt updatedAt';
router.get('/users', async (req: AuthRequest, res) => {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const { status, plan, role } = req.query;
    const page = Math.max(1, Math.min(100000, Number.parseInt(String(req.query.page), 10) || 1));
    const limit = 20;
    const filter: Record<string, unknown> = {};
    if (search) filter.email = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (status === 'active' || status === 'suspended') filter.suspended = status === 'suspended' ? true : { $ne: true };
    if (plan === 'free' || plan === 'basic' || plan === 'premium') filter.$expr = { $eq: [{ $ifNull: ['$planOverride', '$plan'] }, plan] };
    const owner = process.env.ADMIN_OWNER_ID?.trim();
    if (role === 'admin' || role === 'user') {
      if (owner && /^[a-f\d]{24}$/i.test(owner)) {
        if (role === 'admin') filter.$or = [{ role: 'admin' }, { _id: owner }];
        else Object.assign(filter, { role, _id: { $ne: owner } });
      } else filter.role = role;
    }
    const [users, total] = await Promise.all([
      User.find(filter).select(fields).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    res.json({ users: users.map(user => ({
      id: user._id, email: user.email, ...accountAccess(user), owner: isOwner(user._id),
      manual: !!user.planOverride, verified: !!user.isVerified, suspended: !!user.suspended,
      createdAt: user.createdAt, updatedAt: user.updatedAt,
    })), total, limit, page });
  } catch { res.status(503).json({ message: 'Could not load accounts.' }); }
});

router.put('/users/:id/:operation', async (req: AuthRequest, res) => {
  const { id, operation } = req.params;
  const { role, suspended, plan, updatedAt } = req.body || {};
  if (!/^[a-f\d]{24}$/i.test(id)) return res.status(400).json({ message: 'Invalid account ID.' });
  if (id.toLowerCase() === req.user!.id || isOwner(id.toLowerCase())) {
    return res.status(403).json({ message: 'You cannot change your own account or the owner.' });
  }
  if (operation !== 'status' && !isOwner(req.user!.id)) return res.status(403).json({ message: 'Owner access required.' });
  if (!['role', 'status', 'plan'].includes(operation)) return res.sendStatus(404);
  try {
    const target = await User.findById(id).select(fields).lean();
    if (!target) return res.status(404).json({ message: 'User not found.' });
    if (target.role === 'admin' && operation !== 'role') {
      return res.status(403).json({ message: 'Remove the admin role before managing this account.' });
    }
    if (updatedAt && target.updatedAt?.toISOString() !== updatedAt) {
      return res.status(409).json({ message: 'This account changed. Refresh and try again.' });
    }
    let action: string;
    let changes;
    const revoke = { $inc: { sessionVersion: 1 }, $unset: { refreshToken: 1 } };
    if (operation === 'role') {
      if (role !== 'user' && role !== 'admin') return res.status(400).json({ message: 'Invalid role.' });
      if (target.suspended) return res.status(409).json({ message: 'Reactivate this account first.' });
      if (role === target.role) return res.status(409).json({ message: 'Role already assigned.' });
      action = role === 'admin' ? 'Granted admin access' : 'Removed admin access';
      changes = { ...revoke, $set: { role } };
    } else if (operation === 'plan') {
      if (!['free', 'basic', 'premium', 'billing'].includes(plan)) return res.status(400).json({ message: 'Invalid plan.' });
      action = plan === 'billing' ? 'Restored subscription plan' : 'Set access to ' + plan;
      changes = plan === 'billing' ? { $unset: { planOverride: 1 } } : { $set: { planOverride: plan } };
    } else {
      if (typeof suspended !== 'boolean') return res.status(400).json({ message: 'Invalid account status.' });
      if (!!target.suspended === suspended) return res.status(409).json({ message: 'Status already set.' });
      action = suspended ? 'Suspended account' : 'Reactivated account';
      changes = { ...revoke, $set: { suspended } };
    }
    const result = await User.updateOne({ _id: id, role: target.role, updatedAt: target.updatedAt }, changes, { runValidators: true });
    if (!result.matchedCount) return res.status(409).json({ message: 'Account changed. Refresh and try again.' });
    const logged = await audit(req, action, id, target.email);
    if (operation === 'status' && suspended) {
      endPreviousCalls(id.toLowerCase(), '');
      await ScreenShareSession.updateMany({ candidateId: id, status: 'active' }, { status: 'stopped' })
        .catch(() => console.error('[admin] Could not close existing share records'));
    }
    res.json({ message: action, logged });
  } catch { res.status(503).json({ message: 'Could not update this account.' }); }
});

// Keep account history and billing records intact. Suspension replaces partial deletion.
router.delete('/users/:id', (_req, res) => res.status(405).json({ message: 'Suspend this account instead.' }));

router.get('/prompts', async (_req, res) => {
  try {
    const configs = await PromptConfig.find().lean();
    res.json(Object.entries(DEFAULT_PROMPTS).map(([key, content]) => {
      const saved = configs.find(c => c.key === key);
      return { key, name: key.replace(/_/g, ' '), content: saved?.content ?? content,
        updatedBy: saved?.updatedBy || 'System default', updatedAt: saved?.updatedAt };
    }));
  } catch { res.status(503).json({ message: 'Could not load prompt settings.' }); }
});

router.put('/prompts', ownerOnly, async (req: AuthRequest, res) => {
  const { key, content } = req.body || {};
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(DEFAULT_PROMPTS, key) ||
      typeof content !== 'string' || !content.trim() || content.length > 20000) {
    return res.status(400).json({ message: 'Choose a valid prompt and enter up to 20,000 characters.' });
  }
  try {
    const config = await PromptConfig.findOneAndUpdate({ key },
      { $set: { name: key.replace(/_/g, ' '), content, updatedBy: req.user!.email } },
      { upsert: true, new: true, runValidators: true });
    res.json({ message: 'Prompt saved', logged: await audit(req, 'Updated prompt', String(config._id), key) });
  } catch { res.status(503).json({ message: 'Could not save this prompt.' }); }
});

router.get('/logs', async (_req, res) => {
  try {
    res.json(await AdminLog.find().select('adminEmail action details createdAt targetId').sort({ createdAt: -1 }).limit(100).lean());
  } catch { res.status(503).json({ message: 'Could not load admin activity.' }); }
});

export default router;
