import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '../config/env';
import { postgresOptions } from '../db/client';

const valid = {
  DATABASE_URL: 'postgres://localhost:5432/x',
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
    try {
      parseEnv({ ...valid, PORT: 'abcSECRETVAL', TRUST_PROXY: 'xSECRETVAL' });
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain('PORT');
      expect(msg).toContain('TRUST_PROXY');
      expect(msg).not.toContain('SECRETVAL');
    }
  });
  it('TRUST_PROXY is optional and a small integer; SESSION_SECRET is no longer read', () => {
    expect(parseEnv(valid).TRUST_PROXY).toBeUndefined();
    expect(parseEnv({ ...valid, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(() => parseEnv({ ...valid, TRUST_PROXY: '99' })).toThrow(/TRUST_PROXY/);
    expect(parseEnv({ ...valid, SESSION_SECRET: 'left-over-in-an-old-env-file' })).not.toHaveProperty(
      'SESSION_SECRET'
    );
  });
});

describe('parseEnv hardening', () => {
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

describe('postgresOptions (Neon / poolers)', () => {
  it('uses prepared statements on a direct connection and not behind the Neon pooler', () => {
    expect(postgresOptions('postgres://u:p@localhost:5432/lumen', {}).prepare).toBe(true);
    expect(
      postgresOptions('postgres://u:p@ep-cool-123.eu-central-1.aws.neon.tech/db?sslmode=require', {}).prepare
    ).toBe(true);
    expect(
      postgresOptions('postgres://u:p@ep-cool-123-pooler.eu-central-1.aws.neon.tech/db?sslmode=require', {})
        .prepare
    ).toBe(false);
    expect(postgresOptions('postgres://u:p@host/db?pgbouncer=true', {}).prepare).toBe(false);
  });
  it('DB_PREPARE overrides the guess and connection timeouts allow a cold start', () => {
    expect(postgresOptions('postgres://u:p@host-pooler.x/db', { DB_PREPARE: 'true' }).prepare).toBe(true);
    expect(postgresOptions('postgres://u:p@localhost/db', { DB_PREPARE: 'false' }).prepare).toBe(false);
    expect(postgresOptions('postgres://localhost/db', {}).connect_timeout).toBeGreaterThanOrEqual(10);
  });
  it('never throws on an invalid url', () => {
    expect(() => postgresOptions('not a url', {})).not.toThrow();
  });
});
