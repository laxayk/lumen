import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type Logger } from 'pino';
import { pinoHttp, type HttpLogger } from 'pino-http';

/** Defence in depth: even if someone logs an object containing these, they are masked. */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.body',
  '*.cookie',
  '*.apiKey',
  '*.GROQ_API_KEY',
  '*.SESSION_SECRET',
  '*.DATABASE_URL',
  'password',
  'body',
  'text',
  'content'
];

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  return pino({ level, redact: { paths: REDACT_PATHS, censor: '[redacted]' } }, destination);
}

/** Path without the query string (queries can carry user text). */
function safePath(req: IncomingMessage): string {
  return (req.url ?? '').split('?')[0] ?? '';
}

/**
 * Request logging: method, path, status and timing only.
 * Bodies, headers, cookies and query strings are never serialized.
 */
export function createHttpLogger(logger: Logger): HttpLogger {
  return pinoHttp({
    logger,
    genReqId: (_req: IncomingMessage, res: ServerResponse) => {
      const id = randomUUID(); // never trust a client-supplied id
      res.setHeader('X-Request-Id', id);
      return id;
    },
    serializers: {
      req: (req: IncomingMessage & { id?: string }) => ({
        id: req.id,
        method: req.method,
        path: safePath(req)
      }),
      res: (res: ServerResponse) => ({ statusCode: res.statusCode })
    },
    customSuccessMessage: () => 'request completed',
    customErrorMessage: () => 'request failed',
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : 'info')
  });
}

export type { Logger };
