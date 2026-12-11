import argon2 from 'argon2';
import { Router, type CookieOptions, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import {
  SESSION_COOKIE_NAME,
  credentialsSchema,
  loginSchema,
  type AuthResponse,
  type PublicUser
} from '@lumen/shared';
import type { AppDeps } from '../app';
import { HttpError, parseOrThrow, sendError } from '../http';
import { currentUser, requireAuth, sessionTokenFrom } from '../middleware/auth';
import { generateSessionToken, hashSessionToken } from '../middleware/session-token';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// argon2id, OWASP-recommended minimum class: 19 MiB memory, 2 passes, 1 lane.
const ARGON_OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

// Verified against when the email is unknown, so timing does not reveal which emails exist.
const dummyHashPromise = argon2.hash('lumen-dummy-password', ARGON_OPTIONS);

function cookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure, path: '/' };
}

export function authRouter(deps: AppDeps): Router {
  const { repos } = deps;
  // Secure cookies only make sense over HTTPS: browsers (Safari, Firefox) drop them on plain http://localhost,
  // which broke login in the docker-compose run (NODE_ENV=production but served over http://localhost:3000).
  const secure = deps.env.NODE_ENV === 'production' && deps.env.WEB_ORIGIN.startsWith('https://');
  const router = Router();

  const make = (opts: { limit: number; windowMs: number }, kind: 'failed' | 'succeeded', message: string) =>
    rateLimit({
      windowMs: opts.windowMs,
      limit: opts.limit,
      // Failed limiters count only 4xx (legitimate logins are never throttled); the success
      // limiter counts only 2xx (account creation per IP).
      skipSuccessfulRequests: kind === 'failed',
      skipFailedRequests: kind === 'succeeded',
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (req, res) => {
        const reset = (req as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
        const secs = reset ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)) : 60;
        sendError(res, 429, 'rate_limited', message, undefined, secs);
      }
    });
  const failed = deps.authRateLimit ?? { limit: 10, windowMs: 60_000 };
  const created = deps.signupRateLimit ?? { limit: 10, windowMs: 60 * 60_000 };
  // Separate buckets: failed logins, failed signups and successful signups never share a counter.
  const loginLimiter = make(failed, 'failed', 'Too many attempts, try again in a minute');
  const signupFailLimiter = make(failed, 'failed', 'Too many attempts, try again in a minute');
  const signupCreateLimiter = make(
    created,
    'succeeded',
    'Too many accounts created from this network, try again later'
  );

  async function startSession(res: Response, user: PublicUser): Promise<void> {
    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await repos.sessions.create(user.id, hashSessionToken(token), expiresAt);
    res.cookie(SESSION_COOKIE_NAME, token, { ...cookieOptions(secure), expires: expiresAt });
  }

  router.post('/auth/signup', signupFailLimiter, signupCreateLimiter, async (req, res) => {
    const { email, password } = parseOrThrow(credentialsSchema, req.body);
    const passwordHash = await argon2.hash(password, ARGON_OPTIONS);
    const created = await repos.users.create({ email, passwordHash });
    if (!created) throw new HttpError(409, 'email_taken', 'An account with this email already exists');
    const user = { id: created.id, email: created.email };
    await startSession(res, user);
    const body: AuthResponse = { user };
    res.status(201).json(body);
  });

  router.post('/auth/login', loginLimiter, async (req, res) => {
    const { email, password } = parseOrThrow(loginSchema, req.body);
    const found = await repos.users.findByEmail(email);
    const ok = await argon2
      .verify(found?.passwordHash ?? (await dummyHashPromise), password)
      .catch(() => false);
    if (!found || !ok) throw new HttpError(401, 'invalid_credentials', 'Invalid email or password');
    const user = { id: found.id, email: found.email };
    await startSession(res, user);
    const body: AuthResponse = { user };
    res.status(200).json(body);
  });

  router.post('/auth/logout', async (req, res) => {
    const token = sessionTokenFrom(req);
    if (token) {
      const hash = hashSessionToken(token);
      const session = await repos.sessions.resolve(hash);
      if (session) await repos.sessions.delete(session.id, hash);
    }
    res.clearCookie(SESSION_COOKIE_NAME, cookieOptions(secure));
    res.status(204).end();
  });

  router.get('/me', requireAuth(repos), (req, res) => {
    const body: AuthResponse = { user: currentUser(req) };
    res.json(body);
  });

  return router;
}
