import { Writable } from 'node:stream';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { apiErrorSchema, healthResponseSchema } from '@lumen/shared';
import { createApp } from '../app';
import { createLogger } from '../logger';
import type { Repos } from '../repo';

function build(checkDb: () => Promise<boolean> = async () => true) {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    }
  });
  const logger = createLogger('info', sink);
  const app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb,
    repos: {} as Repos
  });
  return { app, lines };
}

describe('api skeleton', () => {
  it('GET /health reports db up and down', async () => {
    const up = await request(build().app).get('/health');
    expect(up.status).toBe(200);
    expect(healthResponseSchema.parse(up.body)).toEqual({ status: 'ok', db: 'up', llm: 'none' });
    const down = await request(build(async () => false).app).get('/health');
    expect(down.body).toEqual({ status: 'ok', db: 'down', llm: 'none' });
  });

  it('unknown route returns the standard 404 shape', async () => {
    const res = await request(build().app).get('/nope');
    expect(res.status).toBe(404);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('not_found');
  });

  it('malformed JSON and oversized bodies use the error shape', async () => {
    const { app } = build();
    const bad = await request(app).post('/x').set('Content-Type', 'application/json').send('{oops');
    expect(bad.status).toBe(400);
    expect(apiErrorSchema.parse(bad.body).error.code).toBe('invalid_json');
    const big = await request(app)
      .post('/x')
      .send({ a: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
    expect(apiErrorSchema.parse(big.body).error.code).toBe('payload_too_large');
  });

  it('sets security headers, request id, and only allows the web origin', async () => {
    const { app } = build();
    const ok = await request(app).get('/health').set('Origin', 'http://localhost:3000');
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['x-powered-by']).toBeUndefined();
    expect(ok.headers['x-request-id']).toBeTruthy();
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const evil = await request(app).get('/health').set('Origin', 'http://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('logs never contain request bodies, cookies or query strings', async () => {
    const { app, lines } = build();
    await request(app)
      .post('/upload?q=SECRET_QUERY')
      .set('Cookie', 'lumen_session=SECRET_COOKIE')
      .send({ text: 'SECRET_DOCUMENT_TEXT', password: 'SECRET_PASSWORD' });
    await request(app).get('/health');
    const out = lines.join('');
    expect(out).toContain('"method":"POST"');
    expect(out).toContain('"path":"/upload"');
    expect(out).toContain('"statusCode":404');
    expect(out).toContain('responseTime');
    for (const s of ['SECRET_DOCUMENT_TEXT', 'SECRET_PASSWORD', 'SECRET_COOKIE', 'SECRET_QUERY']) {
      expect(out).not.toContain(s);
    }
  });
});
