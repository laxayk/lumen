import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, authResponseSchema, SESSION_COOKIE_NAME } from '@lumen/shared';
import { createApp } from '../app';
import { createLogger } from '../logger';
import { hashSessionToken } from '../middleware/session-token';
import { createHarness, type Harness } from './helpers/harness';

let t: Harness;
const sink = new Writable({ write: (_c, _e, cb) => cb() });
const logger = createLogger('silent', sink);

function appFor(
  nodeEnv: 'test' | 'production' = 'test',
  authRateLimit?: { limit: number; windowMs: number },
  origin = 'http://localhost:3000'
) {
  return createApp({
    env: { WEB_ORIGIN: origin, NODE_ENV: nodeEnv },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    authRateLimit: authRateLimit ?? { limit: 1000, windowMs: 60_000 }
  });
}

const cookieOf = (res: request.Response): string => {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? '';
};
const pair = (setCookie: string): string => setCookie.split(';')[0]!;

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('auth API', () => {
  const creds = { email: 'New.User@Example.test', password: 'correct horse battery' };

  it('signup then /me works; response has no hash; cookie is httpOnly + Lax', async () => {
    const app = appFor();
    const res = await request(app).post('/auth/signup').send(creds);
    expect(res.status).toBe(201);
    const body = authResponseSchema.parse(res.body);
    expect(body.user.email).toBe('new.user@example.test');
    expect(JSON.stringify(res.body)).not.toMatch(/hash|password|\$argon2/i);
    const sc = cookieOf(res);
    expect(sc).toMatch(/HttpOnly/i);
    expect(sc).toMatch(/SameSite=Lax/i);
    expect(sc).not.toMatch(/Secure/i);

    const me = await request(app).get('/me').set('Cookie', pair(sc));
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: body.user });
  });

  it('stores the session as a hash and the password as argon2id', async () => {
    const res = await request(appFor())
      .post('/auth/login')
      .send({ email: 'new.user@example.test', password: creds.password });
    expect(res.status).toBe(200);
    const token = decodeURIComponent(pair(cookieOf(res)).split('=')[1]!);
    const rows = await t.h.sql`select id from sessions where id = ${token}`;
    expect(rows).toHaveLength(0);
    const hashed = await t.h.sql`select id from sessions where id = ${hashSessionToken(token)}`;
    expect(hashed).toHaveLength(1);
    const [u] = await t.h.sql`select password_hash from users where email = 'new.user@example.test'`;
    expect(u?.password_hash).toMatch(/^\$argon2id\$/);
  });

  it('cookie is Secure in production when the web origin is https, and not over plain http', async () => {
    const secureRes = await request(appFor('production', undefined, 'https://lumen.example.test'))
      .post('/auth/login')
      .send({ email: 'new.user@example.test', password: creds.password });
    expect(cookieOf(secureRes)).toMatch(/Secure/i);
    // docker compose serves production over http://localhost: a Secure cookie would be dropped by the browser
    const httpRes = await request(appFor('production'))
      .post('/auth/login')
      .send({ email: 'new.user@example.test', password: creds.password });
    expect(cookieOf(httpRes)).not.toMatch(/Secure/i);
  });

  it('duplicate signup is 409 email_taken (case-insensitive)', async () => {
    const res = await request(appFor())
      .post('/auth/signup')
      .send({ email: 'NEW.user@example.test', password: creds.password });
    expect(res.status).toBe(409);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('email_taken');
  });

  it('weak password and bad email are 400 validation_error, without echoing values', async () => {
    const weak = await request(appFor())
      .post('/auth/signup')
      .send({ email: 'x@example.test', password: 'short-9ch' });
    expect(weak.status).toBe(400);
    expect(apiErrorSchema.parse(weak.body).error.code).toBe('validation_error');
    expect(JSON.stringify(weak.body)).not.toContain('short-9ch');
    const bad = await request(appFor())
      .post('/auth/signup')
      .send({ email: 'nope', password: creds.password });
    expect(bad.status).toBe(400);
    const empty = await request(appFor()).post('/auth/signup').send();
    expect(empty.status).toBe(400);
  });

  it('wrong password and unknown email give the identical 401', async () => {
    const app = appFor();
    const wrong = await request(app)
      .post('/auth/login')
      .send({ email: 'new.user@example.test', password: 'wrong password!!' });
    const unknown = await request(app)
      .post('/auth/login')
      .send({ email: 'ghost@example.test', password: 'wrong password!!' });
    const short = await request(app).post('/auth/login').send({ email: 'ghost@example.test', password: 'x' });
    for (const r of [wrong, unknown, short]) {
      expect(r.status).toBe(401);
      expect(r.body).toEqual({
        error: { code: 'invalid_credentials', message: 'Invalid email or password' }
      });
      expect(r.headers['set-cookie']).toBeUndefined();
    }
  });

  it('/me is 401 without a cookie, with a forged token and with an expired session', async () => {
    const app = appFor();
    expect((await request(app).get('/me')).status).toBe(401);
    const forged = await request(app).get('/me').set('Cookie', `${SESSION_COOKIE_NAME}=forged-token`);
    expect(forged.status).toBe(401);
    expect(apiErrorSchema.parse(forged.body).error.code).toBe('unauthorized');
    // a token that is syntactically fine and stored, but expired
    await t.repos.sessions.create(t.a.id, hashSessionToken('expired-token'), new Date(Date.now() - 1000));
    const expired = await request(app).get('/me').set('Cookie', `${SESSION_COOKIE_NAME}=expired-token`);
    expect(expired.status).toBe(401);
    // the hash itself is not a usable token
    const asHash = await request(app)
      .get('/me')
      .set('Cookie', `${SESSION_COOKIE_NAME}=${hashSessionToken(t.a.token)}`);
    expect(asHash.status).toBe(401);
  });

  it('harness cookies authenticate as the right user', async () => {
    const app = appFor();
    const a = await t.asUserA(request(app).get('/me'));
    const b = await t.asUserB(request(app).get('/me'));
    expect(a.body.user.id).toBe(t.a.id);
    expect(b.body.user.id).toBe(t.b.id);
  });

  it('logout is 204, clears the cookie and invalidates the old token', async () => {
    const app = appFor();
    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'new.user@example.test', password: creds.password });
    const c = pair(cookieOf(login));
    expect((await request(app).get('/me').set('Cookie', c)).status).toBe(200);
    const out = await request(app).post('/auth/logout').set('Cookie', c);
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await request(app).get('/me').set('Cookie', c)).status).toBe(401);
    // logging out twice / without a cookie is still 204
    expect((await request(app).post('/auth/logout')).status).toBe(204);
  });

  it('logging out one user does not end another user session', async () => {
    const app = appFor();
    await t.asUserA(request(app).post('/auth/logout'));
    expect((await t.asUserB(request(app).get('/me'))).status).toBe(200);
  });

  it('rate limits repeated failed logins with 429', async () => {
    const app = appFor('test', { limit: 3, windowMs: 60_000 });
    const attempt = () =>
      request(app).post('/auth/login').send({ email: 'ghost@example.test', password: 'whatever12345' });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(apiErrorSchema.parse(blocked.body).error.code).toBe('rate_limited');
  });
});
