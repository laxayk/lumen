import { Router } from 'express';
import type { HealthResponse } from '@lumen/shared';
import type { AppDeps } from '../app';

export function healthRouter({ checkDb }: AppDeps): Router {
  const router = Router();
  router.get('/health', async (_req, res) => {
    const body: HealthResponse = { status: 'ok', db: (await checkDb()) ? 'up' : 'down' };
    res.json(body);
  });
  return router;
}
