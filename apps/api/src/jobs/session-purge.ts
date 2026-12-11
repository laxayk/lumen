import type { Logger } from 'pino';
import type { Repos } from '../repo';

/** Delete expired sessions now and then every `intervalMs` (default hourly). Returns a stop function. */
export function startSessionPurge(repos: Repos, logger: Logger, intervalMs = 60 * 60 * 1000): () => void {
  const run = (): void => {
    repos.sessions.purgeExpired().catch((err: unknown) => logger.error({ err }, 'session purge failed'));
  };
  run();
  const timer = setInterval(run, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
