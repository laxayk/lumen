import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config';
import { errorHandler, notFoundHandler } from './http';
import { createHttpLogger } from './logger';
import type { GateConfig } from './rag/gate';
import type { ChatLlm } from './rag/generate';
import type { EmbedQuery } from './rag/retrieve';
import { createGuards, type Guards } from './limits';
import { noopIngestionQueue, type IngestionQueue } from './jobs/ingestion-queue';
import type { Repos } from './repo';
import { routerFactories } from './routes';

export interface AppDeps {
  env: Pick<Env, 'WEB_ORIGIN' | 'NODE_ENV'>;
  logger: Logger;
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
  repos: Repos;
  /** Failed-attempt limit for login/signup (defaults: 10 per minute per IP). */
  authRateLimit?: { limit: number; windowMs: number };
  /** Per-user upload limit (default 20 per minute). */
  uploadRateLimit?: { limit: number; windowMs: number };
  /** Ingestion hand-off; defaults to a no-op until the worker is wired in. */
  ingestion?: IngestionQueue;
  /** Rate limits and LLM cost guards (defaults from env-less DEFAULT_LIMITS). */
  guards?: Guards;
  /** Groq client (or a mock). Absent = chat returns 503 llm_not_configured. */
  llm?: ChatLlm;
  /** Query embedder (real: embedQuery from ./embed). */
  embedQuery?: EmbedQuery;
  gate?: Partial<GateConfig>;
}

/** Deps after defaults are applied; this is what routers receive. */
export type ResolvedDeps = AppDeps & { ingestion: IngestionQueue; guards: Guards };

export const JSON_BODY_LIMIT = '100kb';

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  // Behind Railway's proxy the client IP (used by rate limiting) comes from X-Forwarded-For.
  if (deps.env.NODE_ENV === 'production') app.set('trust proxy', 1);
  app.use(createHttpLogger(deps.logger));
  app.use(helmet());
  // Only the web origin may call the API from a browser; credentials are needed for the cookie.
  app.use(cors({ origin: (origin, cb) => cb(null, origin === deps.env.WEB_ORIGIN), credentials: true }));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const resolved: ResolvedDeps = {
    ...deps,
    ingestion: deps.ingestion ?? noopIngestionQueue,
    guards: deps.guards ?? createGuards()
  };
  app.use(resolved.guards.ipLimiter);
  for (const make of routerFactories) app.use(make(resolved));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
