import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  authResponseSchema,
  credentialsSchema,
  loginSchema,
  PASSWORD_MAX_LENGTH,
  SESSION_COOKIE_NAME
} from '@lumen/shared';
import { createApp } from '../app';
import { startSessionPurge } from '../jobs/session-purge';
import { createLogger } from '../logger';
import { hashSessionToken } from '../middleware/session-token';
import { toOrTsQuery } from '../repo';
import { cleanFileName } from '../routes/documents';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
const build = (over: Partial<Parameters<typeof createApp>[0]> = {}) =>
  createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    ...over
  });

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('(a) concurrent uploads never 500', () => {
  it('identical bytes uploaded at once: exactly one 202, the rest 409 duplicate', async () => {
    const app = build({ uploadRateLimit: { limit: 1000, windowMs: 60_000 } });
    const body = Buffer.from('identical concurrent upload body');
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        t.asUserA(request(app).post('/documents').attach('file', body, 'race.txt'))
      )
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 202)).toHaveLength(1);
    expect(codes.every((c) => c === 202 || c === 409)).toBe(true);
    const rows = await t.h
      .sql`select count(*)::int n from documents where user_id = ${t.a.id} and name = 'race.txt'`;
    expect(rows[0]!.n).toBe(1);
    const loser = results.find((r) => r.status === 409)!;
    expect(['duplicate', 'replace_required']).toContain(loser.body.error.code);
    expect(loser.body.error.documentId).toBeTruthy();
  });

  it('same name, different bytes at once: one 202, the others 409 replace_required', async () => {
    const app = build({ uploadRateLimit: { limit: 1000, windowMs: 60_000 } });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        t.asUserA(
          request(app)
            .post('/documents')
            .attach('file', Buffer.from(`variant ${i}`), 'samename.txt')
        )
      )
    );
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 202)).toHaveLength(1);
    expect(codes.every((c) => c === 202 || c === 409)).toBe(true);
  });

  it('the live-sha index lets a failed or superseded upload be uploaded again', async () => {
    const app = build();
    const first = await t.asUserA(
      request(app).post('/documents').attach('file', Buffer.from('retry me'), 'retry.txt')
    );
    await t.repos.documents.update(t.a.id, first.body.id, { status: 'failed', error: 'x' });
    const again = await t.asUserA(
      request(app).post('/documents').attach('file', Buffer.from('retry me'), 'retry.txt')
    );
    expect(again.status).toBe(202);
  });
});

describe('(b) proxies and rate limits', () => {
  const body = { email: 'nobody@example.test', password: 'whatever-pass' };

  it('TRUST_PROXY keys limiters on the real client IP from X-Forwarded-For', async () => {
    const app = build({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test', TRUST_PROXY: 2 },
      authRateLimit: { limit: 2, windowMs: 60_000 }
    });
    const login = (ip: string) =>
      request(app).post('/auth/login').set('X-Forwarded-For', `${ip}, 10.0.0.1`).send(body);
    expect((await login('1.1.1.1')).status).toBe(401);
    expect((await login('1.1.1.1')).status).toBe(401);
    expect((await login('1.1.1.1')).status).toBe(429);
    expect((await login('2.2.2.2')).status).toBe(401); // another real client is not throttled
  });

  it('without TRUST_PROXY a spoofed X-Forwarded-For cannot dodge the limit', async () => {
    const app = build({ authRateLimit: { limit: 2, windowMs: 60_000 } });
    const login = (ip: string) => request(app).post('/auth/login').set('X-Forwarded-For', ip).send(body);
    await login('3.3.3.1');
    await login('3.3.3.2');
    expect((await login('3.3.3.3')).status).toBe(429);
  });

  it('successful signups are throttled per IP, separately from failed logins', async () => {
    const app = build({
      authRateLimit: { limit: 50, windowMs: 60_000 },
      signupRateLimit: { limit: 2, windowMs: 3_600_000 }
    });
    const signup = (n: number) =>
      request(app)
        .post('/auth/signup')
        .send({ email: `bulk${n}@example.test`, password: 'long-enough-pass' });
    expect((await signup(1)).status).toBe(201);
    expect((await signup(2)).status).toBe(201);
    const blocked = await signup(3);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(blocked.body.error.retryAfterSeconds).toBeGreaterThan(0);
    // login still works from the same IP: its bucket is separate
    expect(
      (
        await request(app)
          .post('/auth/login')
          .send({ email: 'bulk1@example.test', password: 'long-enough-pass' })
      ).status
    ).toBe(200);
  });

  it('failed logins do not consume the signup bucket', async () => {
    const app = build({ authRateLimit: { limit: 2, windowMs: 60_000 } });
    for (let i = 0; i < 3; i++) await request(app).post('/auth/login').send(body);
    const res = await request(app)
      .post('/auth/signup')
      .send({ email: 'fresh1@example.test', password: 'long-enough-pass' });
    expect(res.status).toBe(201);
  });
});

/** Multer hands over the UTF-8 bytes of the filename as a latin1 string. */
const wire = (s: string): string => Buffer.from(s, 'utf8').toString('latin1');

describe('(c) cleanFileName', () => {
  it('keeps the extension when truncating long names', () => {
    const name = `${'a'.repeat(400)}.pdf`;
    const out = cleanFileName(name);
    expect(out.endsWith('.pdf')).toBe(true);
    expect([...out].length).toBeLessThanOrEqual(200);
  });
  it('strips bidi overrides, zero-width and control characters', () => {
    const sneaky = 'invoice\u202Efdp.exe';
    expect(cleanFileName(wire(sneaky))).toBe('invoicefdp.exe');
    expect(cleanFileName(wire('a\u200Bb\u2066c\u2069d\u0000e\u007f.txt'))).toBe('abcde.txt');
  });
  it('strips path parts and keeps unicode names (latin1 round trip as multer delivers them)', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\x\\r.pdf')).toBe('r.pdf');
    const utf8AsLatin1 = Buffer.from('Übersicht 2024.txt', 'utf8').toString('latin1');
    expect(cleanFileName(utf8AsLatin1)).toBe('Übersicht 2024.txt');
  });
});

describe('(d) UTF-16 text files', () => {
  it('UTF-16LE and BE with a BOM are accepted by the upload route', async () => {
    const app = build();
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Grüße aus Köln', 'utf16le')]);
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Grüße aus Köln', 'utf16le').swap16()]);
    expect((await t.asUserA(request(app).post('/documents').attach('file', le, 'le.txt'))).status).toBe(202);
    expect((await t.asUserA(request(app).post('/documents').attach('file', be, 'be.md'))).status).toBe(202);
  });
  it('binary with NUL bytes and no BOM is still rejected', async () => {
    const res = await t.asUserA(
      request(build())
        .post('/documents')
        .attach('file', Buffer.from([0x68, 0, 0x69, 0, 1, 2]), 'nul.txt')
    );
    expect(res.status).toBe(415);
  });
});

describe('(e) toOrTsQuery with hostile input', () => {
  const hostile = [
    "'; DROP TABLE chunks; --",
    'a\\b\\\\c',
    '!:*&|()<->',
    '"quoted phrase" OR \'x\'',
    'x'.repeat(100_000),
    '😀😀😀 🎉',
    '',
    '   ',
    'नमस्ते दुनिया',
    '\u0000 null \u0000byte',
    `${'word '.repeat(500)}`
  ];
  it('produces a bounded, operator-free query', () => {
    for (const h of hostile) {
      const q = toOrTsQuery(h);
      if (q === null) continue;
      for (const tok of q.split(' | ')) {
        expect(tok.length).toBeLessThanOrEqual(64 * 4);
        expect(tok).toMatch(/^[\p{L}\p{N}\p{M}]+$/u);
      }
      expect(q.split(' | ').length).toBeLessThanOrEqual(32);
    }
    expect(toOrTsQuery('😀 🎉')).toBeNull();
    expect(toOrTsQuery('')).toBeNull();
  });
  it('never makes Postgres throw and never matches other users', async () => {
    for (const h of hostile) {
      await expect(t.repos.chunks.searchText(t.a.id, h)).resolves.toBeDefined();
    }
    await t.repos.documents.update(t.a.id, t.a.documentId, {});
    const hits = await t.repos.chunks.searchText(t.a.id, "secret-b' OR 1=1 --");
    expect(hits.every((h) => h.userId === t.a.id)).toBe(true);
  });
});

describe('(f) Cache-Control', () => {
  it('authenticated JSON, auth and error responses are no-store', async () => {
    const app = build();
    for (const r of [
      t.asUserA(request(app).get('/documents')),
      t.asUserA(request(app).get('/me')),
      request(app).get('/me'),
      request(app).get('/health'),
      request(app).get('/nope')
    ]) {
      expect((await r).headers['cache-control']).toBe('no-store');
    }
  });
});

describe('(g) expired session purge', () => {
  it('removes expired rows at start and keeps live ones', async () => {
    const hash = hashSessionToken('purge-me');
    await t.repos.sessions.create(t.a.id, hash, new Date(Date.now() - 1000));
    const stop = startSessionPurge(t.repos, logger, 3_600_000);
    await new Promise((r) => setTimeout(r, 200));
    stop();
    expect(await t.h.sql`select 1 from sessions where id = ${hash}`).toHaveLength(0);
    expect(await t.repos.sessions.resolve(hashSessionToken(t.a.token))).toBeDefined();
  });
});

describe('(h) password length in code points and an upper bound', () => {
  it('counts emoji as one character each', () => {
    const nine = '😀'.repeat(9);
    const ten = '😀'.repeat(10);
    expect(credentialsSchema.safeParse({ email: 'a@b.co', password: nine }).success).toBe(false);
    expect(credentialsSchema.safeParse({ email: 'a@b.co', password: ten }).success).toBe(true);
  });
  it('rejects passwords over the maximum on signup and login (bounded argon2 work)', async () => {
    const long = 'a'.repeat(PASSWORD_MAX_LENGTH + 1);
    expect(credentialsSchema.safeParse({ email: 'a@b.co', password: long }).success).toBe(false);
    expect(loginSchema.safeParse({ email: 'a@b.co', password: long }).success).toBe(false);
    const app = build();
    const res = await request(app)
      .post('/auth/signup')
      .send({ email: 'dos@example.test', password: 'x'.repeat(100_000) });
    expect(res.status).toBe(400);
    const ok = await request(app)
      .post('/auth/signup')
      .send({ email: 'emoji@example.test', password: '😀'.repeat(10) });
    expect(ok.status).toBe(201);
    authResponseSchema.parse(ok.body);
    expect(ok.headers['set-cookie']?.toString()).toContain(SESSION_COOKIE_NAME);
  });
});

describe('(i) SESSION_SECRET', () => {
  it('is not read anywhere in the API (tokens are 256-bit random, stored as SHA-256)', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const root = new URL('..', import.meta.url).pathname;
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const p = join(d, n);
        return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.includes('__tests__') ? [p] : [];
      });
    const users = walk(root).filter((f) =>
      /process\.env\.SESSION_SECRET|env\.SESSION_SECRET/.test(readFileSync(f, 'utf8'))
    );
    expect(users).toEqual([]);
    expect(axisVector(0)).toHaveLength(384);
  });
});
