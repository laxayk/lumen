import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import type { ApiError } from '@lumen/shared';
import { ZodError, type ZodType } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly documentId?: string,
    /** For 429/503: seconds until the client may retry (also sent as Retry-After). */
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, code = 'bad_request') => new HttpError(400, code, message);
export const unauthorized = (message = 'Authentication required') =>
  new HttpError(401, 'unauthorized', message);
/** Used for missing AND foreign resources: never reveal that someone else's id exists. */
export const notFound = (message = 'Not found') => new HttpError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict') => new HttpError(409, code, message);

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  documentId?: string,
  retryAfterSeconds?: number
): void {
  const body: ApiError = {
    error: {
      code,
      message,
      ...(documentId ? { documentId } : {}),
      ...(retryAfterSeconds ? { retryAfterSeconds } : {})
    }
  };
  if (retryAfterSeconds) res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(status).json(body);
}

/** Parse with zod; throws a 400 whose message lists fields, never values. */
export function parseOrThrow<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw validationError(result.error);
}

function validationError(err: ZodError): HttpError {
  const detail = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
  return new HttpError(400, 'validation_error', detail || 'Invalid request');
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  sendError(res, 404, 'not_found', 'Route not found');
};

interface BodyParserError {
  type?: string;
  status?: number;
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    sendError(res, err.status, err.code, err.message, err.documentId, err.retryAfterSeconds);
    return;
  }
  if (err instanceof ZodError) {
    const e = validationError(err);
    sendError(res, e.status, e.code, e.message);
    return;
  }
  const bp = err as BodyParserError;
  if (bp?.type === 'entity.too.large') {
    sendError(res, 413, 'payload_too_large', 'Request body is too large');
    return;
  }
  if (
    bp?.type === 'entity.parse.failed' ||
    bp?.type === 'charset.unsupported' ||
    bp?.type === 'encoding.unsupported'
  ) {
    sendError(res, 400, 'invalid_json', 'Request body could not be parsed');
    return;
  }
  // Unknown error: log the error object (not the request) and return a generic message.
  // The logger's `err` serializer drops the message (it may embed document text).
  (req as { log?: { error: (o: unknown, m: string) => void } }).log?.error({ err }, 'unhandled error');
  sendError(res, 500, 'internal_error', 'Something went wrong');
};
