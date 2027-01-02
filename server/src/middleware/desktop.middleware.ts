import type { RequestHandler } from 'express';
import type { IncomingHttpHeaders } from 'node:http';

export const desktopMessage = 'Open CareerCopilot for Windows to use the assistant or share a screen.';

// Block normal browsers, including stale web builds and tabs pointed at the
// renderer. Headers are not proof of installation. Keep JWT and ticket checks.
export function isDesktopRenderer(headers: IncomingHttpHeaders) {
  return /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/.test(headers.origin || '') &&
    /\bElectron\/\d+/i.test(headers['user-agent'] || '');
}

export const desktopOnly: RequestHandler = (req, res, next) => {
  if (!isDesktopRenderer(req.headers)) {
    res.status(403).json({ message: desktopMessage });
    return;
  }
  next();
};
