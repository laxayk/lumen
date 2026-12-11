import { describe, expect, it } from 'vitest';
import { apiErrorSchema, authResponseSchema, credentialsSchema, healthResponseSchema } from './index';

describe('shared schemas', () => {
  it('normalises email and rejects short passwords', () => {
    expect(credentialsSchema.parse({ email: ' A@B.com ', password: 'longenough' }).email).toBe('a@b.com');
    expect(credentialsSchema.safeParse({ email: 'a@b.com', password: 'short123' }).success).toBe(false);
    expect(credentialsSchema.safeParse({ email: 'nope', password: 'longenough' }).success).toBe(false);
  });
  it('validates response shapes', () => {
    expect(apiErrorSchema.safeParse({ error: { code: 'x', message: 'y' } }).success).toBe(true);
    expect(authResponseSchema.safeParse({ user: { id: '1', email: 'a@b.com' } }).success).toBe(true);
    expect(healthResponseSchema.safeParse({ status: 'ok', db: 'down', llm: 'none' }).success).toBe(true);
  });
});
