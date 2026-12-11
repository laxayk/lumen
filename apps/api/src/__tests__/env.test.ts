import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '../config/env';

const valid = {
  DATABASE_URL: 'postgres://localhost:5432/x',
  SESSION_SECRET: 'x'.repeat(32),
  WEB_ORIGIN: 'http://localhost:3000'
};

describe('parseEnv', () => {
  it('accepts a valid env and applies defaults', () => {
    const env = parseEnv(valid);
    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe('development');
  });
  it('names the missing DATABASE_URL', () => {
    const { DATABASE_URL: _d, ...rest } = valid;
    try {
      parseEnv(rest);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      expect((e as EnvError).variables).toContain('DATABASE_URL');
      expect((e as EnvError).message).toContain('DATABASE_URL');
    }
  });
  it('treats empty strings as missing', () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });
  it('rejects invalid values without echoing them', () => {
    const secret = 'short-secret-value';
    try {
      parseEnv({ ...valid, SESSION_SECRET: secret, PORT: 'abc' });
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain('SESSION_SECRET');
      expect(msg).toContain('PORT');
      expect(msg).not.toContain(secret);
    }
  });
});
