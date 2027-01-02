import { desktopMessage, isDesktopRenderer } from '../middleware/desktop.middleware';
import { randomBytes } from 'crypto';
import jwt from 'jsonwebtoken';
import { Server, Socket } from 'socket.io';
import { ScreenShareService } from '../services/screenShare.service';

type Role = 'host' | 'viewer';
type Call = { host?: Socket; viewer?: Socket; timer: NodeJS.Timeout; owner: string };
const calls = new Map<string, Call>();
// Like the in-memory Socket.IO adapter, tickets live on the signalling process.
const ticketKey = randomBytes(32);

export function issueShareTicket(sessionId: string, role: Role, expiresAt: string) {
  return jwt.sign({ sessionId, role, exp: Math.floor(Date.parse(expiresAt) / 1000) }, ticketKey);
}

export function endCall(id: string, reason = 'stopped') {
  const call = calls.get(id);
  if (!call) return;
  calls.delete(id);
  clearTimeout(call.timer);
  for (const peer of [call.host, call.viewer]) {
    peer?.emit('ended', reason);
    peer?.disconnect();
  }
}

export function endPreviousCalls(owner: string, except: string) {
  for (const [id, call] of calls) {
    if (call.owner === owner && id !== except) endCall(id);
  }
}

export function setupScreenShareSocket(io: Server) {
  const share = io.of('/screen-share');
  share.use(async (socket, next) => {
    if (!isDesktopRenderer(socket.handshake.headers)) return next(new Error(desktopMessage));
    try {
      const { sessionId, role } = jwt.verify(socket.handshake.auth.ticket, ticketKey) as jwt.JwtPayload;
      const session = await ScreenShareService.getSession(sessionId);
      if (!session || session.status !== 'active' || Date.parse(session.expiresAt) <= Date.now()) {
        return next(new Error('This share has ended or expired.'));
      }
      socket.data = { role, session };
      next();
    } catch {
      next(new Error('Please create or join the session again.'));
    }
  });

  share.on('connection', socket => {
    const role: Role = socket.data.role;
    const { sessionId: id, expiresAt, candidateId } = socket.data.session;
    const remaining = Date.parse(expiresAt) - Date.now();
    let call = calls.get(id);
    if (!call) {
      call = { owner: candidateId, timer: setTimeout(() => endCall(id, 'expired'), remaining) };
      calls.set(id, call);
    }
    if (call[role]) {
      socket.emit('ended', 'occupied');
      return socket.disconnect();
    }
    call[role] = socket;
    const peer = () => role === 'host' ? call.viewer : call.host;
    // Never trust a client-supplied room or target. Only the matched peer may receive signals.
    const relay = (event: string) => {
      socket.on(event, payload => {
        if (call[role] === socket && calls.get(id) === call) peer()?.emit(event, payload);
      });
    };
    relay('ice');
    if (role === 'host') {
      relay('offer');
      relay('control-permission');
      socket.on('stop', () => {
        if (calls.get(id)?.host === socket) endCall(id);
      });
    } else {
      relay('answer');
      relay('remote-input');
    }
    socket.on('disconnect', () => {
      if (calls.get(id) !== call || call[role] !== socket) return;
      delete call[role];
      peer()?.emit('peer-left');
      if (!peer()) endCall(id);
    });
    if (call.host && call.viewer) {
      call.viewer.emit('paired');
      call.host.emit('paired');
    }
  });
}
