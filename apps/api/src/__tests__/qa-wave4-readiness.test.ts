import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createAnalyser } from '../jobs/analysis';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { GroqRateLimitedError, type ChatRequest, type ChatResult } from '../llm/groq';
import { createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
let mode: 'ok' | 'rate' = 'ok';
const llm = {
  async chat(_r: ChatRequest): Promise<ChatResult> {
    if (mode === 'rate') throw new GroqRateLimitedError(30);
    return {
      content: JSON.stringify({
        summary: 'A good summary of the fee terms.',
        topics: ['a', 'b', 'c'],
        questions: ['Q1?', 'Q2?']
      }),
      model: 'fast',
      degraded: false
    };
  }
};

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('QA wave 4 readiness', () => {
  // F-summary-retry: POST /documents/:id/summary/retry overwrites an existing good summary with null
  // when the provider is rate limited at retry time (toDocumentColumns(result) with summary === null).
  it('a failed summary retry keeps the existing good summary and suggested questions', async () => {
    const guards = createGuards({ ...DEFAULT_LIMITS, chatPerMin: 1000 });
    const analyse = createAnalyser(llm, guards.budget);
    const worker = new IngestionWorker({
      repos: t.repos,
      logger,
      parse: async () => ({
        pages: [{ page: 1, blocks: [{ kind: 'text' as const, text: 'Fees are due in 30 days.' }] }]
      }),
      loadTokenCounter: async () => (s) => s.split(/\s+/).length,
      embed: async (x) => x.map(() => axisVector(2)),
      analyse
    });
    const app = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      ingestion: worker,
      guards,
      llm,
      analyse
    });
    mode = 'ok';
    const up = await t.asUserA(
      request(app).post('/documents').attach('file', Buffer.from('qa4 summary retry'), 'qa4.txt')
    );
    expect(up.status).toBe(202);
    await worker.idle();
    const id = up.body.id as string;
    const before = (await t.asUserA(request(app).get(`/documents/${id}/summary`))).body.summary;
    expect(before.status).toBe('ready');
    mode = 'rate';
    await t.asUserA(request(app).post(`/documents/${id}/summary/retry`));
    const after = (await t.asUserA(request(app).get(`/documents/${id}/summary`))).body.summary;
    expect(after.status).toBe('ready');
    expect(after.suggestedQuestions).toEqual(before.suggestedQuestions);
  });
});
