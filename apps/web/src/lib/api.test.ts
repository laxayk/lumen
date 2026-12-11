import { describe, expect, it } from 'vitest';
import { ApiError, parseErrorBody } from './api';

describe('parseErrorBody', () => {
  it('reads the contract error shape', () => {
    const e = parseErrorBody(401, {
      error: { code: 'invalid_credentials', message: 'Invalid email or password.' }
    });
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe('invalid_credentials');
    expect(e.status).toBe(401);
  });
  it('falls back safely on unexpected bodies', () => {
    expect(parseErrorBody(500, null).code).toBe('unknown_error');
    expect(parseErrorBody(500, { error: 'x' }).code).toBe('unknown_error');
  });
});

describe('rate limit errors', () => {
  it('keeps retryAfterSeconds', () => {
    const e = parseErrorBody(429, {
      error: { code: 'rate_limited', message: 'Slow down', retryAfterSeconds: 30 }
    });
    expect(e.retryAfterSeconds).toBe(30);
  });
});
