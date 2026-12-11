import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, documentListSchema, documentSchema } from '@lumen/shared';
import { createApp } from '../app';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { createGuards, DEFAULT_LIMITS, type QuotaConfig } from '../limits';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));

function build(quota: Partial<QuotaConfig>) {
  const guards = createGuards({
    ...DEFAULT_LIMITS,
    uploadPerMin: 10_000,
    ipPerMin: 100_000,
    quota: { ...DEFAULT_LIMITS.quota, ...quota }
  });
  const worker = new IngestionWorker({
    repos: t.repos,
    logger,
    parse: async () => ({ pages: [{ page: 1, blocks: [{ kind: 'text', text: 'some words here' }] }] }),
    loadTokenCounter: async () => (s) => s.split(/\s+/).length,
    embed: async (x) => x.map(() => axisVector(2))
  });
  const app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    guards,
    ingestion: worker
  });
  return { app, worker };
}

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

const up = (
  app: ReturnType<typeof build>['app'],
  who: 'A' | 'B',
  body: string,
  name: string,
  path = '/documents'
) => {
  const r = request(app).post(path).attach('file', Buffer.from(body), name);
  return who === 'A' ? t.asUserA(r) : t.asUserB(r);
};
const clearAll = async () => {
  await t.h.sql`delete from documents where name like 'q-%'`;
};

describe('per-user storage quota', () => {
  it('document count cap: 413 quota_exceeded with a friendly message, nothing stored', async () => {
    await clearAll();
    const baseline = (await t.repos.documents.usage(t.b.id)).count;
    const { app, worker } = build({ maxDocsPerUser: baseline + 2 });
    expect((await up(app, 'B', 'one', 'q-1.txt')).status).toBe(202);
    expect((await up(app, 'B', 'two', 'q-2.txt')).status).toBe(202);
    const before = (await t.repos.documents.list(t.b.id)).length;
    const res = await up(app, 'B', 'three', 'q-3.txt');
    expect(res.status).toBe(413);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('quota_exceeded');
    expect(res.body.error.message).toMatch(/limit of \d+ documents.*Delete a document/);
    expect((await t.repos.documents.list(t.b.id)).length).toBe(before);
    await worker.idle();
    // another user is not affected by B's usage
    expect((await up(app, 'A', 'other user fine', 'q-a1.txt')).status).toBe(202);
    await worker.idle();
  });

  it('deleting a document frees its slot', async () => {
    await clearAll();
    const baseline = (await t.repos.documents.usage(t.b.id)).count;
    const { app, worker } = build({ maxDocsPerUser: baseline + 1 });
    const first = await up(app, 'B', 'x1', 'q-d1.txt');
    expect(first.status).toBe(202);
    await worker.idle();
    expect((await up(app, 'B', 'x2', 'q-d2.txt')).status).toBe(413);
    expect((await t.asUserB(request(app).delete(`/documents/${first.body.id}`))).status).toBe(204);
    expect((await up(app, 'B', 'x2', 'q-d2.txt')).status).toBe(202);
    await worker.idle();
  });

  it('byte cap counts current and in-flight documents; superseded versions release their bytes', async () => {
    await clearAll();
    const used = (await t.repos.documents.usage(t.b.id)).bytes;
    const { app, worker } = build({ maxBytesPerUser: used + 100 });
    const v1 = await up(app, 'B', 'a'.repeat(60), 'q-bytes.txt');
    expect(v1.status).toBe(202);
    await worker.idle();
    const tooBig = await up(app, 'B', 'b'.repeat(60), 'q-other.txt');
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.message).toMatch(/larger than the \d+ MB limit/);
    // a replace takes over the old version's bytes: 60 -> 90 fits in 100
    const rep = await up(app, 'B', 'c'.repeat(90), 'q-bytes.txt', `/documents/${v1.body.id}/replace`);
    expect(rep.status).toBe(202);
    await worker.idle();
    expect((await t.repos.documents.usage(t.b.id)).bytes).toBe(used + 90); // v1 released its bytes
    // a replace that would exceed the cap is refused and the old version stays
    const big = await up(app, 'B', 'd'.repeat(101), 'q-bytes.txt', `/documents/${v1.body.id}/replace`);
    expect(big.status).toBe(413);
    expect((await t.repos.documents.usage(t.b.id)).bytes).toBe(used + 90);
  });

  it('replace and keepBoth are checked too (count cap)', async () => {
    await clearAll();
    const baseline = (await t.repos.documents.usage(t.b.id)).count;
    const { app, worker } = build({ maxDocsPerUser: baseline + 1 });
    const d = await up(app, 'B', 'orig', 'q-kb.txt');
    await worker.idle();
    expect((await up(app, 'B', 'copy', 'q-kb.txt', '/documents?keepBoth=true')).status).toBe(413);
    // replacing the same document does not need a free slot
    expect((await up(app, 'B', 'newer', 'q-kb.txt', `/documents/${d.body.id}/replace`)).status).toBe(202);
    await worker.idle();
  });

  it('failed documents do not count', async () => {
    await clearAll();
    const baseline = (await t.repos.documents.usage(t.b.id)).count;
    const { app, worker } = build({ maxDocsPerUser: baseline + 1 });
    const f = await up(app, 'B', 'will fail', 'q-fail.txt');
    await worker.idle();
    await t.repos.documents.update(t.b.id, f.body.id, { status: 'failed', error: 'x' });
    await t.h.sql`update documents set is_current = false where id = ${f.body.id}`;
    expect((await up(app, 'B', 'fits now', 'q-fits.txt')).status).toBe(202);
    await worker.idle();
  });
});

describe('global backstop', () => {
  it('503 service_busy when the total live documents reach MAX_TOTAL_DOCS', async () => {
    await clearAll();
    const live = await t.repos.documents.countLiveAll();
    const { app } = build({ maxTotalDocs: live });
    const res = await up(app, 'A', 'no room', 'q-global.txt');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: 'service_busy' });
    expect(res.body.error.retryAfterSeconds).toBeGreaterThan(0);
    // browsing and the library still work
    expect((await t.asUserA(request(app).get('/documents'))).status).toBe(200);
  });
});

describe('global byte cap', () => {
  it('503 service_busy when stored bytes would exceed MAX_TOTAL_BYTES; a replace only counts the growth', async () => {
    await clearAll();
    const live = await t.repos.documents.liveBytesAll();
    const { app, worker } = build({ maxTotalBytes: live + 20 });
    const ok = await up(app, 'A', '0123456789', 'q-cap.txt'); // 10 bytes fit
    expect(ok.status).toBe(202);
    await worker.idle();
    const big = await up(app, 'B', 'x'.repeat(30), 'q-cap-big.txt');
    expect(big.status).toBe(503);
    expect(big.body.error).toMatchObject({ code: 'service_busy' });
    // replacing the 10-byte file with an 18-byte one grows the total by 8 (cap allows 20)
    const rep = await up(app, 'A', 'y'.repeat(18), 'q-cap.txt', `/documents/${ok.body.id}/replace`);
    expect(rep.status).toBe(202);
    await worker.idle();
    expect((await t.asUserA(request(app).get('/documents'))).status).toBe(200);
  });
});

describe('library list carries card facts', () => {
  it('tablesDetected, injectionCount and hasSummary come with GET /documents and /documents/:id', async () => {
    await clearAll();
    const { app } = build({});
    const d = await t.repos.documents.create(t.a.id, {
      name: 'q-facts.pdf',
      sha256: 'q-facts',
      mime: 'application/pdf',
      size: 1,
      file: Buffer.from('x')
    });
    await t.repos.chunks.insertMany(t.a.id, d.id, [
      { position: 0, page: 1, kind: 'table', content: 'A | B\n1 | 2', embedding: axisVector(1) },
      { position: 1, page: 1, kind: 'table', content: 'C | D\n3 | 4', embedding: axisVector(2) },
      { position: 2, page: 2, kind: 'text', content: 'plain', embedding: axisVector(3) }
    ]);
    await t.repos.documents.update(t.a.id, d.id, {
      summary: 'An overview.',
      injectionFlags: [{ page: 1, snippet: 's', pattern: 'p' }]
    });
    await t.repos.documents.activateVersion(t.a.id, d.id);
    const list = documentListSchema.parse((await t.asUserA(request(app).get('/documents'))).body);
    expect(list.documents.find((x) => x.id === d.id)).toMatchObject({
      tablesDetected: 2,
      injectionCount: 1,
      hasSummary: true
    });
    const detail = documentSchema.parse((await t.asUserA(request(app).get(`/documents/${d.id}`))).body);
    expect(detail).toMatchObject({ tablesDetected: 2, injectionCount: 1, hasSummary: true });
    // a document that was never analysed
    const plain = list.documents.find((x) => x.id === t.a.documentId)!;
    expect(plain).toMatchObject({ injectionCount: 0, hasSummary: false });
    // another user cannot see these facts
    expect((await t.asUserB(request(app).get(`/documents/${d.id}`))).status).toBe(404);
  });
});
