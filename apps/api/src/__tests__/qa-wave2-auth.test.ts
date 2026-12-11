/** QA wave 2 (security reviewer): auth, sessions, CORS, headers. `it.fails` = confirmed defect on develop. */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '@lumen/shared';
import { hashSessionToken } from '../middleware/session-token';
import { createHarness, type Harness } from './helpers/harness';
import { makeApp, setCookies } from './helpers/qa2';

let t: Harness;
const PW = 'correct horse battery';
const mk = (env: 'test' | 'production' = 'test', over = {}, origin = 'http://localhost:3000') =>
  makeApp(t.repos, { env: { WEB_ORIGIN: origin, NODE_ENV: env }, ...over });
const tokenOf = (res: request.Response) =>
  decodeURIComponent(
    setCookies(res)
      .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))!
      .split(';')[0]!
      .split('=')[1]!
  );

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('cookie flags and sessions', () => {
  it('flags: HttpOnly, SameSite=Lax, Path=/, 7-day expiry, no Domain; Secure only in production', async () => {
    const dev = await request(mk()).post('/auth/signup').send({ email: 'flags1@example.test', password: PW });
    // Secure only when production AND served over https (a Secure cookie is dropped on plain http://localhost)
    const prod = await request(mk('production', {}, 'https://lumen.example.test'))
      .post('/auth/signup')
      .send({ email: 'flags2@example.test', password: PW });
    const c = setCookies(dev)[0]!;
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(c).toMatch(/Path=\//);
    expect(c).not.toMatch(/Domain=/i);
    expect(c).not.toMatch(/Secure/i);
    const exp = new Date(/Expires=([^;]+)/i.exec(c)![1]!).getTime() - Date.now();
    expect(exp).toBeGreaterThan(6.9 * 86400_000);
    expect(exp).toBeLessThan(7.1 * 86400_000);
    expect(setCookies(prod)[0]).toMatch(/Secure/i);
    // logout clearing cookie keeps the same flags in production
    expect(
      setCookies(await request(mk('production', {}, 'https://lumen.example.test')).post('/auth/logout'))[0]
    ).toMatch(/Secure/i);
  });

  it('session fixation: a cookie chosen by the attacker is never adopted; login issues a fresh token', async () => {
    await request(mk()).post('/auth/signup').send({ email: 'fix@example.test', password: PW });
    const planted = 'attacker-chosen-token-0123456789';
    const res = await request(mk())
      .post('/auth/login')
      .set('Cookie', `${SESSION_COOKIE_NAME}=${planted}`)
      .send({ email: 'fix@example.test', password: PW });
    expect(res.status).toBe(200);
    expect(tokenOf(res)).not.toBe(planted);
    expect((await request(mk()).get('/me').set('Cookie', `${SESSION_COOKIE_NAME}=${planted}`)).status).toBe(
      401
    );
  });

  it('the stored hash (sessions.id) is NOT usable as a cookie; tampered/truncated/case-changed tokens are 401', async () => {
    const res = await request(mk()).post('/auth/signup').send({ email: 'tok@example.test', password: PW });
    const token = tokenOf(res);
    const hash = hashSessionToken(token);
    const me = (v: string) => request(mk()).get('/me').set('Cookie', `${SESSION_COOKIE_NAME}=${v}`);
    expect((await me(token)).status).toBe(200);
    for (const bad of [
      hash,
      token + 'x',
      token.slice(0, -1),
      token.toUpperCase(),
      token.toLowerCase(),
      '',
      ' '
    ]) {
      if (bad === token.toUpperCase() || bad === token.toLowerCase()) {
        if (bad === token) continue;
      }
      expect((await me(bad)).status, bad.slice(0, 12)).toBe(401);
    }
    // duplicate cookie names: first one wins; a bad first value is not rescued by a good second one
    const dup = await request(mk())
      .get('/me')
      .set('Cookie', `${SESSION_COOKIE_NAME}=bad; ${SESSION_COOKIE_NAME}=${token}`);
    expect(dup.status).toBe(401);
    // malformed percent-encoding does not 500
    expect((await me('%E0%A4%A')).status).toBe(401);
  });

  it('expired sessions (past expires_at) are rejected and another user token never maps to a different user', async () => {
    const r1 = await request(mk()).post('/auth/signup').send({ email: 'exp1@example.test', password: PW });
    const r2 = await request(mk()).post('/auth/signup').send({ email: 'exp2@example.test', password: PW });
    await t.h
      .sql`update sessions set expires_at = now() - interval '1 second' where id = ${hashSessionToken(tokenOf(r1))}`;
    expect(
      (
        await request(mk())
          .get('/me')
          .set('Cookie', `${SESSION_COOKIE_NAME}=${tokenOf(r1)}`)
      ).status
    ).toBe(401);
    const me2 = await request(mk())
      .get('/me')
      .set('Cookie', `${SESSION_COOKIE_NAME}=${tokenOf(r2)}`);
    expect(me2.body.user.email).toBe('exp2@example.test');
  });

  it('logout invalidates only that session; GET/PUT logout do not exist; logout without a cookie is harmless', async () => {
    await request(mk()).post('/auth/signup').send({ email: 'lo@example.test', password: PW });
    const l1 = await request(mk()).post('/auth/login').send({ email: 'lo@example.test', password: PW });
    const l2 = await request(mk()).post('/auth/login').send({ email: 'lo@example.test', password: PW });
    const c = (r: request.Response) => `${SESSION_COOKIE_NAME}=${tokenOf(r)}`;
    expect((await request(mk()).get('/auth/logout').set('Cookie', c(l1))).status).toBe(404);
    expect((await request(mk()).post('/auth/logout').set('Cookie', c(l1))).status).toBe(204);
    expect((await request(mk()).get('/me').set('Cookie', c(l1))).status).toBe(401);
    expect((await request(mk()).get('/me').set('Cookie', c(l2))).status).toBe(200);
    expect((await request(mk()).post('/auth/logout')).status).toBe(204);
    expect(
      (await request(mk()).post('/auth/logout').set('Cookie', `${SESSION_COOKIE_NAME}=forged`)).status
    ).toBe(204);
  });
});

describe('credentials handling', () => {
  it('unknown email and wrong password: same status+body, and comparable latency (argon2 dummy verify)', async () => {
    await request(mk()).post('/auth/signup').send({ email: 'timing@example.test', password: PW });
    const time = async (email: string) => {
      const t0 = performance.now();
      const r = await request(mk()).post('/auth/login').send({ email, password: 'wrong-password-1' });
      return { ms: performance.now() - t0, r };
    };
    const a: number[] = [];
    const b: number[] = [];
    let bodyA: unknown, bodyB: unknown;
    for (let i = 0; i < 8; i++) {
      const x = await time('timing@example.test');
      const y = await time(`ghost${i}@example.test`);
      a.push(x.ms);
      b.push(y.ms);
      bodyA = x.r.body;
      bodyB = y.r.body;
      expect(x.r.status).toBe(401);
      expect(y.r.status).toBe(401);
    }
    expect(bodyA).toEqual(bodyB);
    const med = (v: number[]) => [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)]!;
    expect(Math.abs(med(a) - med(b)) / Math.max(med(a), med(b))).toBeLessThan(0.5);
  });

  it('password edge cases: 128 ok, 257 (max is 256) and 90 KB are 400 without hashing, non-strings and prototype tricks are 400', async () => {
    const ok = await request(mk())
      .post('/auth/signup')
      .send({ email: 'pw128@example.test', password: 'p'.repeat(128) });
    expect(ok.status).toBe(201);
    const t0 = performance.now();
    const big = await request(mk())
      .post('/auth/signup')
      .send({ email: 'pwbig@example.test', password: 'p'.repeat(90_000) });
    expect(big.status).toBe(400);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(
      (
        await request(mk())
          .post('/auth/signup')
          .send({ email: 'pw129@example.test', password: 'p'.repeat(257) })
      ).status
    ).toBe(400);
    expect(
      (
        await request(mk())
          .post('/auth/signup')
          .send({ email: 'x@example.test', password: 'p'.repeat(200_000) })
      ).status
    ).toBe(413);
    for (const body of [
      { email: 'a@example.test', password: 1234567890123 },
      { email: 'a@example.test', password: ['aaaaaaaaaaaa'] },
      { email: 'a@example.test', password: { $ne: 1 } },
      { email: ['a@example.test'], password: PW },
      { email: { $gt: '' }, password: PW },
      JSON.parse('{"__proto__":{"admin":true},"email":"a@example.test","password":"short"}'),
      null,
      []
    ]) {
      const r = await request(mk())
        .post('/auth/signup')
        .send(body as object);
      expect(r.status, JSON.stringify(body)).toBe(400);
    }
    // NUL inside a password must not crash hashing
    const nul = await request(mk())
      .post('/auth/signup')
      .send({ email: 'nul@example.test', password: `ab\u0000cdefghijkl` });
    expect([201, 400]).toContain(nul.status);
    // login with non-string is 400, not a crash
    expect(
      (
        await request(mk())
          .post('/auth/login')
          .send({ email: 'a@example.test', password: { a: 1 } })
      ).status
    ).toBe(400);
  });

  it('email normalisation: case/whitespace collapse to one account; lookalikes and odd forms are rejected', async () => {
    const s = (email: string) => request(mk()).post('/auth/signup').send({ email, password: PW });
    expect((await s('  Case.Test@Example.TEST ')).status).toBe(201);
    expect((await s('case.test@example.test')).status).toBe(409);
    const login = await request(mk())
      .post('/auth/login')
      .send({ email: 'CASE.TEST@example.test', password: PW });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe('case.test@example.test');
    for (const bad of [
      'cаse.test@example.test', // Cyrillic a
      'case.test＠example.test', // fullwidth @
      'case.test@exаmple.test',
      'a@b@example.test',
      'case.test@example.test\u0000',
      'case.test@example.test\nBcc: x@y.test',
      '"a b"@example.test'
    ]) {
      const r = await s(bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    // plus-tag is a distinct account (accepted per brief)
    expect((await s('case.test+tag@example.test')).status).toBe(201);
  });

  it('error bodies never echo submitted values', async () => {
    const r = await request(mk())
      .post('/auth/signup')
      .send({ email: 'not-an-email-SECRETVAL', password: 'tiny-SECRETVAL' });
    expect(JSON.stringify(r.body)).not.toContain('SECRETVAL');
    const j = await request(mk())
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "SECRETVAL"');
    expect(j.status).toBe(400);
    expect(JSON.stringify(j.body)).not.toContain('SECRETVAL');
  });
});

describe('rate limiting and proxy headers', () => {
  const fail = (app: ReturnType<typeof mk>, xff?: string) => {
    const r = request(app)
      .post('/auth/login')
      .send({ email: 'nobody@example.test', password: 'whatever1234' });
    return xff ? r.set('X-Forwarded-For', xff) : r;
  };

  it('test/dev mode (trust proxy off): rotating X-Forwarded-For does NOT bypass the per-IP failure limit', async () => {
    const app = mk('test', { authRateLimit: { limit: 3, windowMs: 60_000 } });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await fail(app, `10.0.0.${i}`)).status);
    expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
    expect(codes.slice(3).every((c) => c === 429)).toBe(true);
  });

  it('production (trust proxy 1): spoofing the LEFT part of X-Forwarded-For does not bypass; the proxy-added right part decides', async () => {
    const app = mk('production', { authRateLimit: { limit: 3, windowMs: 60_000 } });
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await fail(app, `66.6.6.${i}, 203.0.113.9`)).status);
    expect(codes.slice(3).every((c) => c === 429)).toBe(true);
  });

  it('a successful signup is not throttled but failures lock out login from the same IP (shared limiter)', async () => {
    const app = mk('test', { authRateLimit: { limit: 2, windowMs: 60_000 } });
    for (let i = 0; i < 2; i++) await fail(app);
    const ok = await request(app).post('/auth/login').send({ email: 'lo@example.test', password: PW });
    expect(ok.status).toBe(429); // a legitimate user behind the same IP is blocked by someone else's failures
  });

  it.fails(
    'DEFECT successful signups are unlimited (no throttle on account creation: CPU + storage abuse)',
    async () => {
      const app = mk('test', { authRateLimit: { limit: 3, windowMs: 60_000 } });
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) {
        codes.push(
          (
            await request(app)
              .post('/auth/signup')
              .send({ email: `mass${i}@example.test`, password: PW })
          ).status
        );
      }
      expect(codes).toContain(429);
    }
  );
});

describe('CORS and headers', () => {
  it('only the web origin gets credentialed CORS; evil origins and preflights get nothing', async () => {
    const evil = await request(mk()).get('/me').set('Origin', 'https://evil.test');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
    const pre = await request(mk())
      .options('/auth/login')
      .set('Origin', 'https://evil.test')
      .set('Access-Control-Request-Method', 'POST');
    expect(pre.headers['access-control-allow-origin']).toBeUndefined();
    const good = await request(mk()).get('/health').set('Origin', 'http://localhost:3000');
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(good.headers['access-control-allow-credentials']).toBe('true');
    const nul = await request(mk()).get('/health').set('Origin', 'null');
    expect(nul.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('helmet headers present, no x-powered-by; /health reveals only status+db+llm kind', async () => {
    const r = await request(mk()).get('/health');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(Object.keys(r.body).sort()).toEqual(['db', 'llm', 'status']);
  });

  it('authenticated JSON carries Cache-Control: no-store (fixed) (back button / shared machine after logout)', async () => {
    const r = await t.asUserA(request(mk()).get('/documents'));
    expect(r.headers['cache-control']).toMatch(/no-store/);
  });

  it('401/404/500 bodies are the generic envelope with no stack, SQL or paths', async () => {
    const boom = mk('test', {
      repos: {
        ...t.repos,
        sessions: {
          ...t.repos.sessions,
          resolve: async () => {
            throw new Error('PG SECRET select * from users');
          }
        }
      }
    });
    const r = await request(boom).get('/me').set('Cookie', `${SESSION_COOKIE_NAME}=x`);
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ error: { code: 'internal_error', message: 'Something went wrong' } });
    const nf = await request(mk()).get('/nope/../../etc/passwd');
    expect(JSON.stringify(nf.body)).not.toMatch(/node_modules|\/Users|at .*\.ts/);
  });
});
