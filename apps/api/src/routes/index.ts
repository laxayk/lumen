import type { Router } from 'express';
import type { AppDeps } from '../app';
import { healthRouter } from './health';

/**
 * Router registry. To add routes, append one line: `(deps) => myRouter(deps)`.
 * Routers are mounted at the app root (the web app strips its /api prefix).
 */
export const routerFactories: Array<(deps: AppDeps) => Router> = [
  healthRouter
  // auth (LUM-005), documents, chat ... are added here by their tickets
];
