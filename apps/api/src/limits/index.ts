import type { Request, RequestHandler } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { sendError } from '../http';
import { LlmBudget, type BudgetLimits } from './budget';

export { LlmBudget, DEFAULT_BUDGET, type BudgetLimits } from './budget';

export interface LimitConfig {
  /** Uploads per user per minute. */
  uploadPerMin: number;
  /** Chat messages per user per minute. */
  chatPerMin: number;
  /** Any request per IP per minute (flood protection). */
  ipPerMin: number;
  budget: BudgetLimits;
  quota: QuotaConfig;
}

export interface QuotaConfig {
  /** Current + in-flight documents one user may hold. */
  maxDocsPerUser: number;
  /** Total stored file bytes of those documents. */
  maxBytesPerUser: number;
  /** Backstop across all users (small free database). */
  maxTotalDocs: number;
  /** Backstop on stored file bytes across all users (a 0.5 GB free database holds the files as bytea). */
  maxTotalBytes: number;
}

export const DEFAULT_LIMITS: LimitConfig = {
  uploadPerMin: 20,
  chatPerMin: 10,
  ipPerMin: 300,
  budget: { perUserPerDay: 100, globalPerDay: 1000 },
  quota: {
    maxDocsPerUser: 30,
    maxBytesPerUser: 100 * 1024 * 1024,
    maxTotalDocs: 2000,
    maxTotalBytes: 300 * 1024 * 1024
  }
};

function limiter(
  limit: number,
  windowMs: number,
  key: (req: Request) => string,
  message: string
): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: key,
    validate: { keyGeneratorIpFallback: false },
    handler: (req, res) => {
      const reset = (req as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const secs = reset
        ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);
      sendError(res, 429, 'rate_limited', message, undefined, secs);
    }
  });
}

export interface Guards {
  config: LimitConfig;
  budget: LlmBudget;
  /** Mount app-wide: per-IP flood protection. */
  ipLimiter: RequestHandler;
  /** Mount on the chat message route AFTER requireAuth: per-user per-minute limit. */
  chatLimiter: RequestHandler;
}

/**
 * Cost guards. In the chat route (LUM-021), in this order:
 *   requireAuth(repos), guards.chatLimiter, handler { guards.budget.consume(user.id) ... LLM call ... }
 * and on a provider 429 call guards.budget.tripBreaker(retryAfterSeconds).
 */
export function createGuards(config: LimitConfig = DEFAULT_LIMITS, now?: () => number): Guards {
  const windowMs = 60_000;
  return {
    config,
    budget: new LlmBudget(config.budget, now),
    ipLimiter: limiter(
      config.ipPerMin,
      windowMs,
      (req) => ipKeyGenerator(req.ip ?? 'unknown'),
      'Too many requests, slow down and try again shortly'
    ),
    chatLimiter: limiter(
      config.chatPerMin,
      windowMs,
      (req) => req.user?.id ?? 'anonymous',
      'You are sending questions too fast. Please wait a moment and try again.'
    )
  };
}
