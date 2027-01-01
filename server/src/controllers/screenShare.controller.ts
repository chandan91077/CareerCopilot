import { Response } from 'express';
import { createHmac, randomUUID } from 'crypto';
import { endCall, endPreviousCalls, issueShareTicket } from '../socket/screenShare.socket';
import { AuthRequest } from '../middleware/auth.middleware';
import { ScreenShareService } from '../services/screenShare.service';

// Optional coturn REST credentials expire with the share. Never send the
// relay's shared secret or a permanent TURN password to the client.
function iceServers(expiresAt: string) {
  const stun = { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };
  const urls = process.env.TURN_URLS?.split(',').map(url => url.trim()).filter(url => /^turns?:\S+$/.test(url));
  const secret = process.env.TURN_SECRET;
  if (!secret || !urls?.length) return [stun];
  const username = Math.ceil(Date.parse(expiresAt) / 1000) + ':' + randomUUID();
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return [stun, { urls, username, credential }];
}

export class ScreenShareController {
  /**
   * POST /api/screen-share/create
   * Candidate creates a new screen sharing session
   */
  static async createSession(req: AuthRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      const durationMinutes = Number(req.body.durationMinutes ?? 60);
      if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 60) {
        return res.status(400).json({ message: 'Choose a duration from 1 to 60 minutes.' });
      }
      const result = await ScreenShareService.createSession(req.user.id, durationMinutes);

      endPreviousCalls(req.user.id, result.sessionId);
      return res.status(201).json({
        ...result, iceServers: iceServers(result.expiresAt), ticket: issueShareTicket(result.sessionId, 'host', result.expiresAt)
      });
    } catch (error: any) {
      console.error('[SCREEN-SHARE] Error creating session:', error);
      return res.status(500).json({ message: 'Failed to create screen sharing session' });
    }
  }

  /**
   * POST /api/screen-share/join
   * Viewer joins a screen sharing session with ID and temporary password
   */
  static async joinSession(req: AuthRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required to view screen share' });
      }

      const { sessionId, password } = req.body;
      if (typeof sessionId !== 'string' || typeof password !== 'string' || !sessionId || !password) {
        return res.status(400).json({ message: 'Session ID and Password are required' });
      }

      const result = await ScreenShareService.joinSession(sessionId, password);
      if (!result.ok || !result.sessionId || !result.expiresAt) {
        return res.status(result.statusCode || 400).json({ message: result.error });
      }

      return res.json({
        ...result, iceServers: iceServers(result.expiresAt), ticket: issueShareTicket(result.sessionId, 'viewer', result.expiresAt)
      });
    } catch (error: any) {
      console.error('[SCREEN-SHARE] Error joining session:', error);
      return res.status(500).json({ message: 'Failed to validate screen sharing credentials' });
    }
  }

  /**
   * POST /api/screen-share/stop
   * Candidate explicitly stops active screen share session
   */
  static async stopSession(req: AuthRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      const { sessionId } = req.body;
      if (!sessionId) {
        return res.status(400).json({ message: 'Session ID is required' });
      }

      const result = await ScreenShareService.stopSession(sessionId, req.user.id);
      if (!result.ok) {
        return res.status(result.statusCode || 400).json({ message: result.error });
      }

      endCall(result.sessionId!);
      return res.json({ message: 'Screen sharing session stopped successfully', sessionId: result.sessionId });
    } catch (error: any) {
      console.error('[SCREEN-SHARE] Error stopping session:', error);
      return res.status(500).json({ message: 'Failed to stop screen sharing session' });
    }
  }

  /**
   * GET /api/screen-share/active
   * Get active session for logged-in candidate
   */
  static async getActiveSession(req: AuthRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      const activeSession = await ScreenShareService.getActiveSessionForCandidate(req.user.id);
      return res.json({ activeSession });
    } catch (error: any) {
      console.error('[SCREEN-SHARE] Error fetching active session:', error);
      return res.status(500).json({ message: 'Failed to fetch active session' });
    }
  }

  /**
   * GET /api/screen-share/:sessionId
   * Get details of a session by ID
   */
  static async getSession(req: AuthRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      const { sessionId } = req.params;
      const session = await ScreenShareService.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ message: 'Session not found' });
      }

      return res.json(session);
    } catch (error: any) {
      console.error('[SCREEN-SHARE] Error fetching session:', error);
      return res.status(500).json({ message: 'Failed to fetch session status' });
    }
  }
}
