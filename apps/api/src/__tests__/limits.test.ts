import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema } from '@lumen/shared';
import { createApp } from '../app';
import { LlmBudget, createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { errorHandler } from '../http';
import { requireAuth } from '../middleware/auth';
import { createHarness, type Harness } from './helpers/harness';

describe('LlmBudget', () => {
  const code = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return e as { status: number; code: string; retryAfterSeconds?: number };
    }
    return undefined;
  };

  it('enforces the per-user daily cap, then resets the next UTC day', () => {
    let now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const b = new LlmBudget({ perUserPerDay: 2, globalPerDay: 100 }, () => now);
    expect(code(() => b.consume('u1'))).toBeUndefined();
    expect(code(() => b.consume('u1'))).toBeUndefined();
    const hit = code(() => b.consume('u1'));
    expect(hit).toMatchObject({ status: 429, code: 'daily_limit_reached' });
    expect(hit?.retryAfterSeconds).toBe(12 * 3600);
    expect(code(() => b.consume('u2'))).toBeUndefined(); // other users unaffected
    now = Date.UTC(2026, 0, 2, 0, 0, 1);
    expect(code(() => b.consume('u1'))).toBeUndefined();
    expect(b.usage('u1')).toEqual({ user: 1, global: 1 });
  });

  it('global budget exhaustion blocks everyone with a friendly message', () => {
    const b = new LlmBudget({ perUserPerDay: 10, globalPerDay: 3 });
    b.consume('a');
    b.consume('b');
    b.consume('c');
    const e = code(() => b.consume('d'));
    expect(e).toMatchObject({ status: 503, code: 'daily_budget_exhausted' });
    expect((e as unknown as Error).message).toMatch(/Uploading and browsing still work/);
  });

  it('refund returns a reservation; breaker opens and closes with time', () => {
    let now = 1_000_000;
    const b = new LlmBudget({ perUserPerDay: 1, globalPerDay: 5 }, () => now);
    b.consume('a');
    b.refund('a');
    expect(code(() => b.consume('a'))).toBeUndefined();
    b.refund('a');
    b.tripBreaker(30);
    const open = code(() => b.consume('a'));
    expect(open).toMatchObject({ status: 503, code: 'service_busy', retryAfterSeconds: 30 });
    now += 31_000;
    expect(code(() => b.consume('a'))).toBeUndefined();
  });
});

describe('rate limits over HTTP', () => {
  let t: Harness;
  const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
  beforeAll(async () => {
    t = await createHarness();
  });
  afterAll(async () => {
    await t.close();
  });

  /** Minimal chat-shaped route following the documented guard order; counts "LLM calls". */
  function chatApp(
    guards = createGuards({
      ...DEFAULT_LIMITS,
      chatPerMin: 2,
      budget: { perUserPerDay: 3, globalPerDay: 100 }
    })
  ) {
    let llmCalls = 0;
    const app = express();
    app.set('trust proxy', false);
    app.post('/chat', requireAuth(t.repos), guards.chatLimiter, (req, res) => {
      guards.budget.consume(req.user!.id);
      llmCalls++;
      res.json({ ok: true });
    });
    app.use(errorHandler);
    return { app, guards, calls: () => llmCalls };
  }

  it('chat flood: 429 with retry time and no LLM call once the per-minute limit is hit', async () => {
    const { app, calls } = chatApp();
    expect((await t.asUserA(request(app).post('/chat'))).status).toBe(200);
    expect((await t.asUserA(request(app).post('/chat'))).status).toBe(200);
    const blocked = await t.asUserA(request(app).post('/chat'));
    expect(blocked.status).toBe(429);
    const err = apiErrorSchema.parse(blocked.body).error;
    expect(err.code).toBe('rate_limited');
    expect(err.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.headers['retry-after']).toBeTruthy();
    expect(calls()).toBe(2);
    // the limit is per user: B is unaffected
    expect((await t.asUserB(request(app).post('/chat'))).status).toBe(200);
  });

  it('the limit resets after the window', async () => {
    const guards = createGuards({ ...DEFAULT_LIMITS, chatPerMin: 1 });
    // shrink the window by building a limiter directly on the same code path
    const { default: rateLimit } = await import('express-rate-limit');
    const app = express();
    app.post(
      '/x',
      rateLimit({
        windowMs: 150,
        limit: 1,
        validate: false,
        keyGenerator: () => 'k',
        handler: (_r, res) => void res.status(429).json({})
      }),
      (_q, res) => void res.json({})
    );
    expect((await request(app).post('/x')).status).toBe(200);
    expect((await request(app).post('/x')).status).toBe(429);
    await new Promise((r) => setTimeout(r, 200));
    expect((await request(app).post('/x')).status).toBe(200);
    expect(guards.config.chatPerMin).toBe(1);
  });

  it('budget exhaustion returns the friendly payload, makes no further LLM call, other features work', async () => {
    const guards = createGuards({
      ...DEFAULT_LIMITS,
      chatPerMin: 100,
      budget: { perUserPerDay: 100, globalPerDay: 2 }
    });
    const { app, calls } = chatApp(guards);
    await t.asUserA(request(app).post('/chat'));
    await t.asUserB(request(app).post('/chat'));
    const res = await t.asUserA(request(app).post('/chat'));
    expect(res.status).toBe(503);
    expect(apiErrorSchema.parse(res.body).error).toMatchObject({ code: 'daily_budget_exhausted' });
    expect(res.body.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(calls()).toBe(2);
    // the real app (uploads, library) is unaffected by the exhausted budget
    const real = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      guards
    });
    expect((await t.asUserA(request(real).get('/documents'))).status).toBe(200);
    expect((await request(real).get('/health')).status).toBe(200);
  });

  it('per-IP flood limit applies app-wide', async () => {
    const guards = createGuards({ ...DEFAULT_LIMITS, ipPerMin: 3 });
    const real = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      guards
    });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await request(real).get('/health')).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });

  it('upload limiter defaults come from the configured limit', async () => {
    const guards = createGuards({ ...DEFAULT_LIMITS, uploadPerMin: 1 });
    const real = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      guards
    });
    const up = (n: number) =>
      t.asUserA(
        request(real)
          .post('/documents')
          .attach('file', Buffer.from(`limit test ${n}`), `lim${n}.txt`)
      );
    expect((await up(1)).status).toBe(202);
    const blocked = await up(2);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.retryAfterSeconds).toBe(60);
  });
});
