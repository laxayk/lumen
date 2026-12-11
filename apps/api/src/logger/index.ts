import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type Logger } from 'pino';
import { pinoHttp, type HttpLogger } from 'pino-http';

/** Keys whose values may hold document text, user input or secrets, at any depth. */
const SENSITIVE_KEYS = [
  'body',
  'text',
  'content',
  'chunks',
  'chunk',
  'quote',
  'quotes',
  'snippet',
  'prompt',
  'messages',
  'question',
  'answer',
  'summary',
  'file',
  'buffer',
  'password',
  'passwordHash',
  'cookie',
  'authorization',
  'token',
  'apiKey',
  'GROQ_API_KEY',
  'SESSION_SECRET',
  'DATABASE_URL'
];
// fast-redact wildcards match exactly one level (and array indices), so expand to a fixed depth.
const MAX_DEPTH = 6;

/** Defence in depth: even if someone logs an object containing these, they are masked. */
export const REDACT_PATHS: string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  ...SENSITIVE_KEYS.flatMap((key) => Array.from({ length: MAX_DEPTH }, (_, d) => `${'*.'.repeat(d)}${key}`))
];

/**
 * Error serializer that never writes the message: library errors (pdf.js, postgres) can embed
 * document or row content. Keeps the class name, code and the stack frames (file paths only).
 */
export function safeError(err: unknown): Record<string, unknown> {
  // pino hands custom `err` serializers an already-serialized plain object, not an Error.
  if (typeof err !== 'object' || err === null) return { name: typeof err };
  const e = err as { name?: unknown; type?: unknown; code?: unknown; stack?: unknown };
  const name = typeof e.name === 'string' ? e.name : typeof e.type === 'string' ? e.type : 'Error';
  const frames = (typeof e.stack === 'string' ? e.stack : '')
    .split('\n')
    .map((l) => l.trim())
    // Only real "at fn (file:line:col)" frames: a message containing newlines cannot smuggle text in.
    .filter((l) => /^at .*:\d+:\d+\)?$/.test(l))
    .slice(0, 6);
  return {
    name,
    ...(typeof e.code === 'string' || typeof e.code === 'number' ? { code: e.code } : {}),
    frames
  };
}

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  return pino(
    { level, redact: { paths: REDACT_PATHS, censor: '[redacted]' }, serializers: { err: safeError } },
    destination
  );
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
      res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
      err: safeError
    },
    customSuccessMessage: () => 'request completed',
    customErrorMessage: () => 'request failed',
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : 'info')
  });
}

export type { Logger };
