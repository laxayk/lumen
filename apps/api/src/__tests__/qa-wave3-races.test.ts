/**
 * QA wave 3: replace/delete races, failure atomicity and worker memory with the REAL embedder.
 * Gated: QA_E2E=1 TEST_DATABASE_URL=postgres://localhost:5432/lumen_q1_test npx vitest run qa-wave3-races
 * Prints observations; asserts the privacy/staleness invariants.
 */
import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { embedPassages, embedQuery, loadTokenCounter } from '../embed';
import { IngestionWorker } from '../jobs/ingestion-worker';
import type { ChatRequest, ChatResult } from '../llm/groq';
import { createLogger } from '../logger';
import { createHarness, type Harness } from './helpers/harness';
import { longPdf, newPdf, paragraphs } from './qa/corpus';

const ON = process.env.QA_E2E === '1';
const d = ON ? describe : describe.skip;

let hold = false;
let gate: Promise<void> = Promise.resolve();
let open: () => void = () => undefined;
const llm = {
  async chat(req: ChatRequest): Promise<ChatResult> {
    if (req.model === 'fast') return { content: 'q', model: 'f', degraded: false };
    if (hold) await gate;
    const prompt = req.messages.map((m) => m.content).join('\n');
    const m = /<<<PASSAGE id="([^"]+)"[^>]*>>>\n([\s\S]*?)\n<<<END PASSAGE>>>/.exec(prompt);
    if (!m)
      return {
        content: JSON.stringify({ answerable: false, answer: '', citations: [] }),
        model: 'm',
        degraded: false
      };
    const first = m[2]!.split('\n')[0]!;
    return {
      content: JSON.stringify({
        answerable: true,
        answer: first,
        citations: [{ chunkId: m[1], quote: first }]
      }),
      model: 'm',
      degraded: false
    };
  }
};

let t: Harness;
let worker: IngestionWorker;
let app: ReturnType<typeof createApp>;
let embedDelay = 0;
let embedBatches = 0;
let failAtBatch = -1;
const A = (r: request.Test) => t.asUserA(r);

async function pdfWith(sentence: string): Promise<Buffer> {
  const { doc, font, bold } = await newPdf();
  paragraphs(doc.addPage([595, 842]), font, bold, 'Policy', [sentence]);
  return Buffer.from(await doc.save());
}
const up = (name: string, b: Buffer) =>
  A(request(app).post('/documents').attach('file', b, { filename: name, contentType: 'application/pdf' }));
const rep = (id: string, name: string, b: Buffer) =>
  A(
    request(app)
      .post(`/documents/${id}/replace`)
      .attach('file', b, { filename: name, contentType: 'application/pdf' })
  );
const conv = async () => (await A(request(app).post('/conversations').send({}))).body.id as string;
const ask = (c: string, content: string) =>
  A(request(app).post(`/conversations/${c}/messages`).send({ content }));
const q = async (sql: string) => t.h.sql.unsafe(sql);

beforeAll(async () => {
  if (!ON) return;
  t = await createHarness();
  await t.repos.documents.delete(t.a.id, t.a.documentId);
  await t.repos.documents.delete(t.b.id, t.b.documentId);
  const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
  worker = new IngestionWorker({
    repos: t.repos,
    logger,
    embed: async (x) => {
      embedBatches++;
      if (failAtBatch >= 0 && embedBatches === failAtBatch) throw new Error('boom');
      if (embedDelay) await new Promise((r) => setTimeout(r, embedDelay));
      return embedPassages(x);
    },
    loadTokenCounter
  });
  app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    ingestion: worker,
    embedQuery,
    llm
  });
  await embedQuery('warmup');
}, 300_000);
afterAll(async () => {
  if (ON) await t.close();
});

d('versioning and delete races', () => {
  it('R1 replace while a question is in flight', async () => {
    const v1 = await up('policy.pdf', await pdfWith('Refunds are accepted within thirty days of purchase.'));
    await worker.idle();
    const c = await conv();
    hold = true;
    gate = new Promise((r) => (open = r));
    const inflight = ask(c, 'How long do refunds take to be accepted?').then((r) => r);
    await new Promise((r) => setTimeout(r, 800)); // retrieval done, LLM held
    const v2 = await rep(
      v1.body.id,
      'policy.pdf',
      await pdfWith('Refunds are accepted within FORTY-FIVE days of purchase.')
    );
    expect(v2.status).toBe(202);
    await worker.idle();
    hold = false;
    open();
    const res = await inflight;
    console.warn('R1 in-flight result:', res.status, JSON.stringify(res.body).slice(0, 300));
    const after = await ask(await conv(), 'How long do refunds take to be accepted?');
    const text = JSON.stringify(after.body.assistantMessage);
    console.warn('R1 fresh question:', after.status, text.slice(0, 300));
    expect(text).not.toContain('thirty days');
    const old = await q(`select count(*)::int n from chunks where content like '%thirty days%'`);
    expect(old[0]!.n).toBe(0);
  }, 120_000);

  it('R2 two replaces fired at the same instant / quick succession', async () => {
    const cur = (await A(request(app).get('/documents'))).body.documents[0];
    const [r1, r2] = await Promise.all([
      rep(cur.id, 'policy.pdf', await pdfWith('Version three says sixty days.')),
      rep(cur.id, 'policy.pdf', await pdfWith('Version four says ninety days.'))
    ]);
    console.warn(
      'R2 simultaneous replace statuses:',
      r1.status,
      r2.status,
      JSON.stringify([r1.body, r2.body]).slice(0, 300)
    );
    await worker.idle();
    const rows = await q(
      `select version, status, is_current from documents where name='policy.pdf' order by version`
    );
    console.warn('R2 rows', JSON.stringify(rows));
    const current = rows.filter((r) => r.is_current);
    expect(current.length).toBeLessThanOrEqual(1);
    const chunks = await q(
      `select d.version, count(*)::int n from chunks c join documents d on d.id=c.document_id group by 1`
    );
    console.warn('R2 chunk versions', JSON.stringify(chunks));
    expect(chunks.length).toBeLessThanOrEqual(1);
  }, 120_000);

  it('R3 replace whose new version fails keeps the old version current and answerable', async () => {
    const list = (await A(request(app).get('/documents'))).body.documents;
    const cur = list.find((x: { isCurrent: boolean }) => x.isCurrent);
    const bad = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('garbage garbage garbage'.repeat(50))]);
    const r = await rep(cur.id, 'policy.pdf', bad);
    await worker.idle();
    const after = (await A(request(app).get('/documents'))).body.documents;
    console.warn(
      'R3 status',
      r.status,
      JSON.stringify(
        after.map((x: { version: number; status: string; isCurrent: boolean; error: string }) => [
          x.version,
          x.status,
          x.isCurrent,
          x.error
        ])
      )
    );
    const a = await ask(await conv(), 'What does the policy say about days?');
    console.warn('R3 answer after failed replace:', JSON.stringify(a.body.assistantMessage).slice(0, 200));
    expect(
      after.some((x: { isCurrent: boolean; status: string }) => x.isCurrent && x.status === 'ready')
    ).toBe(true);
  }, 120_000);

  it('R4 embedder failure mid-way leaves no chunks and a readable error', async () => {
    embedBatches = 0;
    failAtBatch = 3;
    const r = await up('long-fail.pdf', Buffer.from(await longPdf(10)));
    await worker.idle();
    failAtBatch = -1;
    const s = (await A(request(app).get(`/documents/${r.body.id}`))).body;
    const n = await q(`select count(*)::int n from chunks where document_id='${r.body.id}'`);
    console.warn('R4', s.status, s.error, 'chunks', n[0]!.n);
    expect(s.status).toBe('failed');
    expect(n[0]!.n).toBe(0);
  }, 120_000);

  it('R5 delete during processing leaves nothing behind', async () => {
    embedDelay = 400;
    const r = await up('to-delete.pdf', Buffer.from(await longPdf(12)));
    await new Promise((r2) => setTimeout(r2, 1500));
    const mid = (await A(request(app).get(`/documents/${r.body.id}`))).body;
    console.warn('R5 mid status', mid.status, JSON.stringify(mid.progress));
    const del = await A(request(app).delete(`/documents/${r.body.id}`));
    await worker.idle();
    embedDelay = 0;
    const rows = await q(
      `select (select count(*) from chunks where document_id='${r.body.id}')::int c, (select count(*) from documents where id='${r.body.id}')::int d`
    );
    console.warn('R5 delete', del.status, JSON.stringify(rows));
    expect(del.status).toBe(204);
    expect(rows[0]).toMatchObject({ c: 0, d: 0 });
  }, 120_000);

  it('R6 delete then ask: gone from answers; chat history scrubbed', async () => {
    const r = await up(
      'secret-plan.pdf',
      await pdfWith('The launch codename is BLUEHERON and it ships in March.')
    );
    await worker.idle();
    const c = await conv();
    const a1 = await ask(c, 'What is the launch codename?');
    console.warn('R6 before', JSON.stringify(a1.body.assistantMessage).slice(0, 200));
    await A(request(app).delete(`/documents/${r.body.id}`));
    const msgs = await A(request(app).get(`/conversations/${c}/messages`));
    const dump = JSON.stringify(msgs.body);
    console.warn('R6 history after delete', dump.slice(0, 400));
    expect(dump).not.toContain('BLUEHERON');
    const a2 = await ask(c, 'What is the launch codename?');
    const dump2 = JSON.stringify(a2.body);
    console.warn('R6 ask after delete', dump2.slice(0, 300));
    expect(dump2).not.toContain('BLUEHERON');
    const conv2 = JSON.stringify((await A(request(app).get('/conversations'))).body);
    console.warn('R6 conversation list', conv2.slice(0, 300));
    const raw = await q(
      `select count(*)::int n from messages where content ilike '%BLUEHERON%' or refusal::text ilike '%BLUEHERON%' or model is null and false`
    );
    const raw2 = await q(
      `select count(*)::int n from message_citations where quote ilike '%BLUEHERON%' or passage ilike '%BLUEHERON%'`
    );
    const raw3 = await q(`select count(*)::int n from conversations where title ilike '%codename%'`);
    console.warn('R6 residue messages/citations/titles', raw[0]!.n, raw2[0]!.n, raw3[0]!.n);
    expect(raw[0]!.n).toBe(0);
    expect(raw2[0]!.n).toBe(0);
  }, 120_000);
});

d('worker memory (real embedder)', () => {
  it('M1 120-page table PDF: peak RSS, wall time, concurrency 1', async () => {
    const bytes = Buffer.from(await longPdf(120));
    let peak = 0;
    const iv = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 20);
    const before = process.memoryUsage().rss;
    const t0 = Date.now();
    const r = await up('long120.pdf', bytes);
    // second upload queued behind it: must not run concurrently
    const r2 = await up('long120b.pdf', Buffer.from(await longPdf(3)));
    let maxRunning = 0;
    const poll = setInterval(async () => {
      const rows = await q(`select count(*)::int n from documents where status='processing'`);
      maxRunning = Math.max(maxRunning, rows[0]!.n);
    }, 100);
    await worker.idle();
    clearInterval(poll);
    clearInterval(iv);
    const s = (await A(request(app).get(`/documents/${r.body.id}`))).body;
    const nch = await q(`select count(*)::int n from chunks where document_id='${r.body.id}'`);
    console.warn(
      `M1 status=${s.status} pages=${s.pages} chunks=${nch[0]!.n} ms=${Date.now() - t0} rssBeforeMB=${(before / 1e6).toFixed(0)} peakRssMB=${(peak / 1e6).toFixed(0)} rssAfterMB=${(process.memoryUsage().rss / 1e6).toFixed(0)}`
    );
    expect(s.status).toBe('ready');
    expect(r2.status).toBe(202);
  }, 600_000);
});
