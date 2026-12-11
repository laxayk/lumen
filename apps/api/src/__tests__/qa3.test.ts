import { Writable } from 'node:stream';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { documentSchema, documentSummaryResponseSchema } from '@lumen/shared';
import { createApp } from '../app';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { createAnalyser } from '../jobs/analysis';
import { createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
const llm = {
  chat: async () => ({
    content: JSON.stringify({ summary: 'S.', topics: ['a'], questions: ['q?'] }),
    model: 'm',
    degraded: false
  })
};

function build() {
  const guards = createGuards({
    ...DEFAULT_LIMITS,
    uploadPerMin: 10_000,
    chatPerMin: 10_000,
    ipPerMin: 100_000
  });
  const analyse = createAnalyser(llm, guards.budget);
  const worker = new IngestionWorker({
    repos: t.repos,
    logger,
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
  return { app, worker };
}

async function pdfWithBlankPages(total: number, blank: number[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= total; i++) {
    const page = doc.addPage([595, 842]);
    if (!blank.includes(i)) {
      page.drawText(
        `Page ${i}: ordinary paragraph about the contract terms and obligations of both parties.`,
        {
          x: 50,
          y: 780,
          size: 11,
          font
        }
      );
    }
  }
  return Buffer.from(await doc.save());
}

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('(1) unreadable pages are persisted and shown', () => {
  it('a half-scanned PDF stores emptyPages and exposes them on the list, detail and summary', async () => {
    const { app, worker } = build();
    const bytes = await pdfWithBlankPages(12, [1, 7]);
    const up = await t.asUserA(request(app).post('/documents').attach('file', bytes, 'half.pdf'));
    expect(up.status).toBe(202);
    await worker.idle();
    const detail = documentSchema.parse((await t.asUserA(request(app).get(`/documents/${up.body.id}`))).body);
    expect(detail).toMatchObject({ status: 'ready', pages: 12, emptyPages: [1, 7] });
    const list = (await t.asUserA(request(app).get('/documents'))).body.documents;
    expect(list.find((d: { id: string }) => d.id === up.body.id).emptyPages).toEqual([1, 7]);
    const summary = documentSummaryResponseSchema.parse(
      (await t.asUserA(request(app).get(`/documents/${up.body.id}/summary`))).body
    ).summary;
    expect(summary.facts.emptyPages).toEqual([1, 7]);
  });

  it('a fully readable document has empty coverage arrays and other users see nothing of it', async () => {
    const { app, worker } = build();
    const bytes = await pdfWithBlankPages(5, []);
    const up = await t.asUserA(request(app).post('/documents').attach('file', bytes, 'full.pdf'));
    await worker.idle();
    expect((await t.asUserA(request(app).get(`/documents/${up.body.id}`))).body.emptyPages).toEqual([]);
    expect((await t.asUserB(request(app).get(`/documents/${up.body.id}`))).status).toBe(404);
  });
});

describe('(3) simultaneous replaces never 500', () => {
  it('N parallel replaces of one document: one 202, the rest 409 (never 500)', async () => {
    const { app, worker } = build();
    const first = await t.asUserA(
      request(app).post('/documents').attach('file', Buffer.from('base text'), 'dup-rep.txt')
    );
    await worker.idle();
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        t.asUserA(
          request(app)
            .post(`/documents/${first.body.id}/replace`)
            .attach('file', Buffer.from(`new body ${i}`), 'dup-rep.txt')
        )
      )
    );
    const codes = results.map((r) => r.status);
    expect(codes.filter((c) => c === 202)).toHaveLength(1);
    expect(codes.every((c) => c === 202 || c === 409)).toBe(true);
    const lost = results.find((r) => r.status === 409)!;
    expect(['replace_in_progress', 'duplicate']).toContain(lost.body.error.code);
    await worker.idle();
  });

  it('parallel keepBoth uploads of one name never 500', async () => {
    const { app, worker } = build();
    await t.asUserA(request(app).post('/documents').attach('file', Buffer.from('orig'), 'kb.txt'));
    await worker.idle();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        t.asUserA(
          request(app)
            .post('/documents?keepBoth=true')
            .attach('file', Buffer.from(`copy ${i}`), 'kb.txt')
        )
      )
    );
    expect(results.every((r) => r.status === 202 || r.status === 409)).toBe(true);
    expect(results.some((r) => r.status === 202)).toBe(true);
    await worker.idle();
  });
});

describe('(2) a question in flight while its document is replaced', () => {
  const CHUNK_OLD = 'Refund policy OLDVERSION: returns accepted within thirty days.';
  async function seedDoc(name: string, version: number, text: string) {
    const d = await t.repos.documents.create(t.a.id, {
      name,
      sha256: `${name}-${version}-${Math.random()}`,
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('x'),
      version
    });
    await t.repos.chunks.insertMany(t.a.id, d.id, [
      { position: 0, page: 1, kind: 'text', content: text, embedding: axisVector(4) }
    ]);
    return d;
  }

  function chatApp(onAnswer: () => Promise<void>, marker = 'Refund policy') {
    let answers = 0;
    const answering = {
      async chat(req: { messages: Array<{ content: string }> }) {
        answers++;
        const prompt = req.messages.map((m) => m.content).join('\n');
        // answer from the passage about the refund policy (other documents may be retrieved too)
        const m = [
          ...prompt.matchAll(/<<<PASSAGE id="([^"]+)"[^>]*>>>\n([\s\S]*?)\n<<<END PASSAGE>>>/g)
        ].find((x) => x[2]!.includes(marker));
        await onAnswer(); // the swap happens while the model is "thinking"
        const quote = m![2]!.slice(0, 20);
        return {
          content: JSON.stringify({
            answerable: true,
            answer: 'CHURNMARK refund policy accepted returns.',
            citations: [{ chunkId: m![1], quote }]
          }),
          model: 'm',
          degraded: false
        };
      }
    };
    const app = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger,
      checkDb: async () => true,
      repos: t.repos,
      guards: createGuards({ ...DEFAULT_LIMITS, chatPerMin: 10_000, ipPerMin: 100_000 }),
      llm: answering,
      embedQuery: async () => axisVector(4)
    });
    return { app, answers: () => answers };
  }

  it('retries once against the new version and saves a normal answer', async () => {
    const w1 = await seedDoc('flight2.txt', 1, CHUNK_OLD);
    await t.repos.documents.activateVersion(t.a.id, w1.id);
    let swapped = false;
    const chat = chatApp(async () => {
      if (swapped) return;
      swapped = true; // the replace completes while the model is answering
      const w2 = await seedDoc(
        'flight2.txt',
        2,
        'Refund policy NEWVERSION: returns accepted within ten days.'
      );
      await t.repos.documents.activateVersion(t.a.id, w2.id);
    });
    const c = await t.asUserA(request(chat.app).post('/conversations'));
    const res = await t.asUserA(
      request(chat.app)
        .post(`/conversations/${c.body.id}/messages`)
        .send({ content: 'What is the refund policy?' })
    );
    expect(res.status).toBe(200);
    expect(res.body.assistantMessage.status).toBe('ok');
    expect(res.body.assistantMessage.citations[0]).toMatchObject({ version: 2, documentName: 'flight2.txt' });
    expect(JSON.stringify(res.body)).not.toContain('OLDVERSION');
    expect(chat.answers()).toBe(2);
    const stored = (await t.asUserA(request(chat.app).get(`/conversations/${c.body.id}/messages`))).body
      .messages;
    expect(stored).toHaveLength(2);
  });

  it('if the sources move on the retry too: 409 documents_changed and nothing is saved', async () => {
    let version = 1;
    const base = await seedDoc('churn.txt', version, 'CHURNMARK refund policy v1 accepted returns.');
    await t.repos.documents.activateVersion(t.a.id, base.id);
    const { app } = chatApp(async () => {
      version++;
      const next = await seedDoc(
        'churn.txt',
        version,
        `CHURNMARK refund policy v${version} accepted returns.`
      );
      await t.repos.documents.activateVersion(t.a.id, next.id);
    }, 'CHURNMARK');
    const c = await t.asUserA(request(app).post('/conversations'));
    const res = await t.asUserA(
      request(app)
        .post(`/conversations/${c.body.id}/messages`)
        .send({ content: 'What is the refund policy?' })
    );
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'documents_changed',
      message: 'Your documents changed while answering; please ask again.'
    });
    const stored = (await t.asUserA(request(app).get(`/conversations/${c.body.id}/messages`))).body.messages;
    expect(stored).toEqual([]);
    const title = (await t.asUserA(request(app).get('/conversations'))).body.conversations.find(
      (x: { id: string }) => x.id === c.body.id
    ).title;
    expect(title).toBe('New chat');
  });
});

describe('(4) crash loop guard and job timeouts', () => {
  const okParse = async () => ({
    pages: [{ page: 1, blocks: [{ kind: 'text' as const, text: 'some readable text' }] }]
  });
  const mkWorker = (over: Partial<ConstructorParameters<typeof IngestionWorker>[0]> = {}) =>
    new IngestionWorker({
      repos: t.repos,
      logger,
      parse: okParse,
      loadTokenCounter: async () => (s) => s.split(/\s+/).length,
      embed: async (x) => x.map(() => axisVector(2)),
      ...over
    });
  let n = 0;
  const stuckDoc = async (attempts: number) => {
    const d = await t.repos.documents.create(t.a.id, {
      name: `loop-${++n}.txt`,
      sha256: `loop-${n}-${Math.random()}`,
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('x')
    });
    await t.h.sql`update documents set ingest_attempts = ${attempts} where id = ${d.id}`;
    return d;
  };

  it('a document that already started twice is failed on the next boot without being parsed', async () => {
    let parsed = 0;
    const w = mkWorker({ parse: async () => (parsed++, okParse()) });
    const d = await stuckDoc(2);
    await w.recover();
    await w.idle();
    const row = await t.repos.documents.get(t.a.id, d.id);
    expect(row).toMatchObject({ status: 'failed' });
    expect(row?.error).toMatch(/interrupted repeatedly/);
    expect(parsed).toBe(0);
    expect(await t.repos.chunks.countByDocument(t.a.id, d.id)).toBe(0);
  });

  it('the first two starts are allowed: the counter goes up and a normal run still completes', async () => {
    const w = mkWorker();
    const d = await stuckDoc(1); // one earlier interrupted start
    await w.recover();
    await w.idle();
    const row = await t.repos.documents.get(t.a.id, d.id);
    expect(row?.status).toBe('ready');
    const attempts = await t.h.sql`select ingest_attempts n from documents where id = ${d.id}`;
    expect(attempts[0]?.n).toBe(2);
  });

  it('parsing is stopped after the time limit with a readable reason', async () => {
    const w = mkWorker({ parse: () => new Promise(() => undefined), timeoutMs: 150 });
    const d = await stuckDoc(0);
    w.enqueue(t.a.id, d.id);
    await w.idle();
    const row = await t.repos.documents.get(t.a.id, d.id);
    expect(row).toMatchObject({ status: 'failed' });
    expect(row?.error).toMatch(/took too long/);
    expect(await t.repos.chunks.countByDocument(t.a.id, d.id)).toBe(0);
  });

  it('a hanging summary never blocks or undoes ready', async () => {
    const w = mkWorker({ analyse: () => new Promise(() => undefined), timeoutMs: 150 });
    const d = await stuckDoc(0);
    w.enqueue(t.a.id, d.id);
    await w.idle();
    expect(await t.repos.documents.get(t.a.id, d.id)).toMatchObject({ status: 'ready', isCurrent: true });
  });
});
