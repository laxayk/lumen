import { Writable } from 'node:stream';
import request from 'supertest';
import { createApp, type AppDeps } from '../../app';
import type { IngestionQueue } from '../../jobs/ingestion-queue';
import { createLogger } from '../../logger';
import type { Repos } from '../../repo';

/** Captures everything the logger writes, so tests can assert on what leaked. */
export function logCapture(level = 'trace') {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString('utf8'));
      cb();
    }
  });
  return { logger: createLogger(level, sink), text: () => lines.join(''), lines };
}

export const silentLogger = process.env.QA2_DEBUG
  ? createLogger('error')
  : createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));

export function makeApp(repos: Repos, over: Partial<AppDeps> = {}) {
  return createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger: silentLogger,
    checkDb: async () => true,
    repos,
    authRateLimit: { limit: 10_000, windowMs: 60_000 },
    uploadRateLimit: { limit: 10_000, windowMs: 60_000 },
    ...over
  });
}

export const recordingQueue = (): IngestionQueue & { calls: Array<[string, string]> } => {
  const calls: Array<[string, string]> = [];
  return {
    calls,
    enqueue(u, d) {
      calls.push([u, d]);
    }
  };
};

export const pdfBytes = (body = 'x') => Buffer.from(`%PDF-1.4\n% ${body}\n%%EOF`);

export const setCookies = (res: request.Response): string[] =>
  (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
