import { Router, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { User, Profile } from '../models';

import { accessKey, refreshKey, accountAccess } from '../middleware/auth.middleware';

const router = Router();

function generateTokens(user: any) {
  const token = jwt.sign(
    { id: user._id, email: user.email, ...accountAccess(user), version: user.sessionVersion ?? 0, kind: 'access' },
    accessKey,
    { expiresIn: '30d' }
  );
  const refreshToken = jwt.sign(
    { id: user._id, version: user.sessionVersion ?? 0, kind: 'refresh' },
    refreshKey,
    { expiresIn: '90d' }
  );
  return { token, refreshToken };
}

// POST /register
router.post('/register', async (req: Request, res: Response) => {
  const { email, password, firstName, lastName, targetRole } = req.body;

  try {
    if (typeof email !== 'string' || !email || typeof password !== 'string' || !password || !firstName || !lastName || !targetRole) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const verificationToken = randomBytes(32).toString('hex');

    const user = new User({ email, passwordHash, verificationToken, role: 'user', isVerified: false });
    await user.save();

    // Create the Profile
    const profile = new Profile({
      user: user._id,
      firstName,
      lastName,
      targetRole,
      skills: [],
    });
    await profile.save();

    // Log the verification link for local environment testing
    console.log(`[AUTH] Verification token created for user: ${email} -> ${verificationToken}`);

    const { token, refreshToken } = generateTokens(user);
    user.refreshToken = refreshToken;
    await user.save();

    return res.status(201).json({
      token,
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        ...accountAccess(user),
        isVerified: user.isVerified,
      },
      profile: {
        firstName: profile.firstName,
        lastName: profile.lastName,
        targetRole: profile.targetRole,
      }
    });
  } catch (error: any) {
    console.error('Registration error:', error);
    return res.status(500).json({ message: 'Server error during registration' });
  }
});

// POST /login
router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;

  try {
    if (typeof email !== 'string' || !email || typeof password !== 'string' || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    if (user.suspended || user.archived) return res.status(403).json({ message: 'Account suspended. Contact support.' });
    const profile = await Profile.findOne({ user: user._id });
    const { token, refreshToken } = generateTokens(user);
    user.refreshToken = refreshToken;
    await user.save();

    return res.json({
      token,
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        ...accountAccess(user),
        isVerified: user.isVerified,
      },
      profile: profile ? {
        firstName: profile.firstName,
        lastName: profile.lastName,
        targetRole: profile.targetRole,
        skills: profile.skills,
        experienceYears: profile.experienceYears,
      } : null
    });
  } catch (error: any) {
    console.error('Login error:', error);
    return res.status(500).json({ message: 'Server error during login' });
  }
});

// POST /refresh
router.post('/refresh', async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  try {
    if (!refreshToken) {
      return res.status(400).json({ message: 'Refresh token is required' });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(refreshToken, refreshKey, { algorithms: ['HS256'] });
      if (decoded.kind !== 'refresh') throw new Error();
    } catch (err) {
      return res.status(401).json({ message: 'Invalid or expired refresh token' });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    if (user.suspended || user.archived || decoded.version !== user.sessionVersion) {
      return res.status(401).json({ message: 'Access changed. Please sign in again.' });
    }
    const tokens = generateTokens(user);
    user.refreshToken = tokens.refreshToken;
    await user.save();

    return res.json({
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      user: {
        id: user._id,
        email: user.email,
        ...accountAccess(user),
        isVerified: user.isVerified,
      }
    });
  } catch (error: any) {
    console.error('Refresh token error:', error);
    return res.status(500).json({ message: 'Server error during token refresh' });
  }
});

// POST /verify-email
router.post('/verify-email', async (req: Request, res: Response) => {
  const { token } = req.body;

  try {
    if (typeof token !== 'string' || !token) {
      return res.status(400).json({ message: 'Verification token is required' });
    }

    const user = await User.findOne({ verificationToken: token });
    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired verification token' });
    }

    user.isVerified = true;
    user.verificationToken = undefined;
    await user.save();

    return res.json({ message: 'Email verified successfully', isVerified: true });
  } catch (error: any) {
    console.error('Email verification error:', error);
    return res.status(500).json({ message: 'Server error during verification' });
  }
});

// POST /forgot-password
router.post('/forgot-password', async (req: Request, res: Response) => {
  const { email } = req.body;

  try {
    if (typeof email !== 'string' || !email) {
      return res.status(400).json({ message: 'Email is required' });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: 'No user registered with this email' });
    }

    const token = randomBytes(32).toString('hex');
    user.resetPasswordToken = token;
    user.resetPasswordExpires = new Date(Date.now() + 3600000); // 1 hour
    await user.save();

    console.log(`[AUTH] Password reset token for ${email} -> ${token}`);

    return res.json({ message: 'Password reset instructions have been logged to the server' });
  } catch (error: any) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ message: 'Server error processing request' });
  }
});

// POST /reset-password
router.post('/reset-password', async (req: Request, res: Response) => {
  const { token, newPassword } = req.body;

  try {
    if (typeof token !== 'string' || !token || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ message: 'Token and new password are required' });
    }

    const user = await User.findOne({
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: new Date() }
    });

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired reset token' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.sessionVersion += 1;
    user.refreshToken = undefined;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    return res.json({ message: 'Password has been updated successfully' });
  } catch (error: any) {
    console.error('Reset password error:', error);
    return res.status(500).json({ message: 'Server error resetting password' });
  }
});

export default router;
