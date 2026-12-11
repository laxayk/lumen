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

describe('parseEnv hardening', () => {
  it('rejects the .env.example SESSION_SECRET placeholder in production only', () => {
    const placeholder = 'change-me-to-a-long-random-string';
    expect(() => parseEnv({ ...valid, NODE_ENV: 'production', SESSION_SECRET: placeholder })).toThrow(
      /SESSION_SECRET/
    );
    expect(parseEnv({ ...valid, NODE_ENV: 'development', SESSION_SECRET: placeholder }).SESSION_SECRET).toBe(
      placeholder
    );
    expect(parseEnv({ ...valid, NODE_ENV: 'production' }).NODE_ENV).toBe('production');
  });
  it('never echoes invalid values, including enum, url and number fields', () => {
    try {
      parseEnv({
        ...valid,
        NODE_ENV: 'enumLEAK',
        LOG_LEVEL: 'levelLEAK',
        WEB_ORIGIN: 'urlLEAK',
        PORT: 'portLEAK',
        DATABASE_URL: 'dbLEAK'
      });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toMatch(/LEAK/);
    }
  });
});
