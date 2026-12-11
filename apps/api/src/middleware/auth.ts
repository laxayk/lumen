import type { Request, RequestHandler } from 'express';
import { SESSION_COOKIE_NAME, type PublicUser } from '@lumen/shared';
import { unauthorized } from '../http';
import type { Repos } from '../repo';
import { hashSessionToken } from './session-token';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth. The id here is the userId passed first to every repo call. */
    user?: PublicUser;
  }
}

/** Minimal Cookie header parser (we only need one cookie; no extra dependency). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function sessionTokenFrom(req: Request): string | undefined {
  return readCookie(req.headers.cookie, SESSION_COOKIE_NAME) || undefined;
}

/** 401 unless the cookie holds a valid, unexpired session. Sets req.user. */
export function requireAuth(repos: Repos): RequestHandler {
  return async (req, _res, next) => {
    const token = sessionTokenFrom(req);
    if (!token) return next(unauthorized());
    const user = await repos.sessions.resolve(hashSessionToken(token));
    if (!user) return next(unauthorized());
    req.user = user;
    next();
  };
}

/** The authenticated user. Only call behind requireAuth. */
export function currentUser(req: Request): PublicUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
