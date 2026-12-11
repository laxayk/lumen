import type { Router } from 'express';
import type { ResolvedDeps } from '../app';
import { authRouter } from './auth';
import { conversationsRouter } from './conversations';
import { documentsRouter } from './documents';
import { healthRouter } from './health';

/**
 * Router registry. To add routes, append one line: `(deps) => myRouter(deps)`.
 * Routers are mounted at the app root (the web app strips its /api prefix).
 */
export const routerFactories: Array<(deps: ResolvedDeps) => Router> = [
  healthRouter,
  authRouter,
  documentsRouter,
  conversationsRouter
  // documents, chat ... are added here by their tickets
];
