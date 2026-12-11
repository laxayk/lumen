/** LUM-041: LLM_MODE=fake end to end through the real routes, real embedder, real gate and verifier. */
import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { healthResponseSchema, sendMessageResponseSchema } from '@lumen/shared';
import { createApp } from '../app';
import { parseEnv, EnvError } from '../config/env';
import { embedPassages, embedQuery } from '../embed';
import { analyseDocument } from '../ingest/analyse';
import { createFakeLlm } from '../llm/fake';
import { createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { createHarness, type Harness } from './helpers/harness';

let t: Harness;
const TEXT = [
  'Refund policy. Customers may return a purchase within thirty (30) days for a full refund.',
  'Region | Revenue\nEMEA | $31.7M\nAPAC | $22.4M\nAMER | $48.1M',
  'Support is available on weekdays from nine to five by email.'
];

function app(kind: 'groq' | 'fake' | 'none' = 'fake') {
  return createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
    checkDb: async () => true,
    repos: t.repos,
    guards: createGuards({ ...DEFAULT_LIMITS, chatPerMin: 1000 }),
    llmKind: kind,
    ...(kind === 'fake' ? { llm: createFakeLlm(), embedQuery } : {})
  });
}

beforeAll(async () => {
  t = await createHarness();
  const d = await t.repos.documents.create(t.a.id, {
    name: 'Policy.pdf',
    sha256: 'fake-llm',
    mime: 'application/pdf',
    size: 1,
    file: Buffer.from('x')
  });
  const vectors = await embedPassages(TEXT);
  await t.repos.chunks.insertMany(
    t.a.id,
    d.id,
    TEXT.map((content, i) => ({
      position: i,
      page: i + 1,
      kind: i === 1 ? ('table' as const) : ('text' as const),
      content,
      embedding: vectors[i]!
    }))
  );
  await t.repos.documents.activateVersion(t.a.id, d.id);
}, 120_000);
afterAll(async () => {
  await t.close();
});

async function ask(a: ReturnType<typeof app>, q: string) {
  const c = await t.asUserA(request(a).post('/conversations').send({}));
  const res = await t.asUserA(request(a).post(`/conversations/${c.body.id}/messages`).send({ content: q }));
  expect(res.status).toBe(200);
  return sendMessageResponseSchema.parse(res.body).assistantMessage;
}

describe('LLM_MODE=fake through the real routes', () => {
  it('answers from the retrieved passage with a verified verbatim citation', async () => {
    const m = await ask(app(), 'Within how many days may a purchase be returned for a refund?');
    expect(m.status).toBe('ok');
    expect(m.citations).toHaveLength(1);
    expect(m.citations[0]!.quote).toContain('thirty (30) days');
    expect(TEXT[0]).toContain(m.citations[0]!.quote);
  }, 60_000);

  it('cites a table row verbatim', async () => {
    const m = await ask(app(), 'What is the EMEA revenue?');
    expect(m.status).toBe('ok');
    expect(m.citations[0]!.quote).toContain('$31.7M');
  }, 60_000);

  it('refuses an unrelated question through the real gate', async () => {
    const m = await ask(app(), 'Who won the football world cup in 1998?');
    expect(m.status).toBe('refused');
    expect(m.citations).toHaveLength(0);
  }, 60_000);

  it('analyseDocument gets valid summary, topics and questions', async () => {
    const r = await analyseDocument({
      llm: createFakeLlm(),
      chunks: TEXT.map((text, i) => ({ id: `c${i}`, page: i + 1, text }))
    });
    expect(r.summaryFailure).toBeUndefined();
    expect(r.summary).toContain('thirty (30) days');
    expect(r.suggestedQuestions.length).toBeGreaterThan(0);
    expect(r.suggestedQuestions.every((q) => q.endsWith('?'))).toBe(true);
  });
});

describe('safety and health', () => {
  it('refuses to start with LLM_MODE=fake in production, naming the variable', () => {
    const base = { DATABASE_URL: 'postgres://localhost:5432/x', WEB_ORIGIN: 'http://localhost:3000' };
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', LLM_MODE: 'fake' })).toThrow(EnvError);
    expect(() => parseEnv({ ...base, NODE_ENV: 'production', LLM_MODE: 'fake' })).toThrow(/LLM_MODE/);
    expect(parseEnv({ ...base, NODE_ENV: 'development', LLM_MODE: 'fake' }).LLM_MODE).toBe('fake');
    expect(parseEnv({ ...base, NODE_ENV: 'production', LLM_MODE: 'groq' }).LLM_MODE).toBe('groq');
  });

  it('GET /health reports groq | fake | none', async () => {
    for (const kind of ['fake', 'none', 'groq'] as const) {
      const res = await request(app(kind)).get('/health');
      expect(healthResponseSchema.parse(res.body).llm).toBe(kind);
    }
  });
});
