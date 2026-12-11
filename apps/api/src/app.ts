import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from './config';
import { errorHandler, notFoundHandler } from './http';
import { createHttpLogger } from './logger';
import { routerFactories } from './routes';

export interface AppDeps {
  env: Pick<Env, 'WEB_ORIGIN' | 'NODE_ENV'>;
  logger: Logger;
  /** Resolves true when the database answers. Must not throw. */
  checkDb: () => Promise<boolean>;
}

export const JSON_BODY_LIMIT = '100kb';

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createHttpLogger(deps.logger));
  app.use(helmet());
  // Only the web origin may call the API from a browser; credentials are needed for the cookie.
  app.use(cors({ origin: (origin, cb) => cb(null, origin === deps.env.WEB_ORIGIN), credentials: true }));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  for (const make of routerFactories) app.use(make(deps));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
