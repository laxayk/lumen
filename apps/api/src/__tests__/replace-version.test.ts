import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { createLogger } from '../logger';
import { retrieve } from '../rag/retrieve';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
let failNext = false;
let gate: Promise<void> | undefined;
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
let worker: IngestionWorker;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  t = await createHarness();
  worker = new IngestionWorker({
    repos: t.repos,
    logger,
    // the file text becomes one paragraph; no real parser or model needed
    parse: async (data) => ({
      pages: [{ page: 1, blocks: [{ kind: 'text', text: Buffer.from(data).toString('utf8') }] }]
    }),
    loadTokenCounter: async () => (s) => s.split(/\s+/).length,
    embed: async (texts) => {
      if (gate) await gate;
      if (failNext) throw new Error('embedder down');
      return texts.map(() => axisVector(0));
    }
  });
  app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    ingestion: worker
  });
});
afterAll(async () => {
  await t.close();
});

const embedQ = async () => axisVector(0);
const textsFor = async (userId: string) =>
  (await retrieve(t.repos, embedQ, userId, 'policy')).map((h) => h.text);
const upload = (as: 'A' | 'B', body: string, name: string, path = '/documents') => {
  const r = request(app).post(path).attach('file', Buffer.from(body), name);
  return as === 'A' ? t.asUserA(r) : t.asUserB(r);
};

describe('replace version', () => {
  it('replace flow: old keeps answering while v2 processes, then v2 alone; old rows gone', async () => {
    const v1 = await upload('A', 'policy v1: refunds take OLDTERM', 'terms.txt');
    expect(v1.status).toBe(202);
    await worker.idle();
    expect((await textsFor(t.a.id)).some((x) => x.includes('OLDTERM'))).toBe(true);

    // clash is reported with the existing id, so the UI can offer Replace
    const clash = await upload('A', 'policy v2: refunds take NEWTERM', 'terms.txt');
    expect(clash.status).toBe(409);
    expect(clash.body.error).toMatchObject({ code: 'replace_required', documentId: v1.body.id });

    // an answer that cited v1 exists
    const conv = await t.repos.conversations.create(t.a.id, { title: 'terms' });
    const msg = await t.repos.messages.add(t.a.id, conv.id, { role: 'assistant', content: 'OLDTERM' });
    const [c1] = await t.repos.chunks.listByDocument(t.a.id, v1.body.id);
    await t.repos.citations.addMany(t.a.id, msg.id, [
      {
        documentId: v1.body.id,
        chunkId: c1!.id,
        docName: 'terms.txt',
        docVersion: 1,
        page: 1,
        quote: 'OLDTERM'
      }
    ]);

    // hold v2 in the embedder: during processing only v1 answers
    let release!: () => void;
    gate = new Promise<void>((r) => (release = r));
    const rep = await upload(
      'A',
      'policy v2: refunds take NEWTERM',
      'terms-final.txt',
      `/documents/${v1.body.id}/replace`
    );
    expect(rep.status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    const during = await textsFor(t.a.id);
    expect(during.some((x) => x.includes('OLDTERM'))).toBe(true);
    expect(during.some((x) => x.includes('NEWTERM'))).toBe(false);
    const list = (await t.asUserA(request(app).get('/documents'))).body.documents;
    expect(list.find((d: { id: string }) => d.id === rep.body.id)).toMatchObject({
      status: 'processing',
      isCurrent: false,
      version: 2,
      name: 'terms.txt'
    });
    // a second replace while one is running is refused
    const again = await upload('A', 'third body', 'x.txt', `/documents/${v1.body.id}/replace`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('replace_in_progress');

    release();
    gate = undefined;
    await worker.idle();

    const after = await textsFor(t.a.id);
    expect(after.some((x) => x.includes('NEWTERM'))).toBe(true);
    expect(after.some((x) => x.includes('OLDTERM'))).toBe(false); // never both
    expect(await t.repos.chunks.countByDocument(t.a.id, v1.body.id)).toBe(0);
    expect(await t.repos.documents.getFile(t.a.id, v1.body.id)).toBeNull();
    const shown = (await t.asUserA(request(app).get('/documents'))).body.documents.filter(
      (d: { name: string }) => d.name === 'terms.txt'
    );
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ id: rep.body.id, version: 2, isCurrent: true, status: 'ready' });
    // the old answer stays, still labelled with its version, citation row preserved
    const cites = await t.repos.citations.listByMessage(t.a.id, msg.id);
    expect(cites[0]).toMatchObject({ docVersion: 1, docName: 'terms.txt', quote: 'OLDTERM' });
    expect((await t.repos.messages.get(t.a.id, msg.id))?.status).toBe('ok');
  });

  it('a failed replacement leaves the old version current and unchanged', async () => {
    const v1 = await upload('A', 'stable policy text', 'stable.txt');
    await worker.idle();
    failNext = true;
    const rep = await upload('A', 'broken new policy', 'stable.txt', `/documents/${v1.body.id}/replace`);
    expect(rep.status).toBe(202);
    await worker.idle();
    failNext = false;
    const old = await t.repos.documents.get(t.a.id, v1.body.id);
    expect(old).toMatchObject({ isCurrent: true, status: 'ready' });
    expect(await t.repos.chunks.countByDocument(t.a.id, v1.body.id)).toBe(1);
    expect(await t.repos.documents.getFile(t.a.id, v1.body.id)).not.toBeNull();
    const failed = await t.repos.documents.get(t.a.id, rep.body.id);
    expect(failed?.status).toBe('failed');
    expect(await t.repos.chunks.countByDocument(t.a.id, rep.body.id)).toBe(0);
    expect((await textsFor(t.a.id)).some((x) => x.includes('stable policy'))).toBe(true);
    // retry works and becomes v3
    const retry = await upload('A', 'fixed new policy', 'stable.txt', `/documents/${v1.body.id}/replace`);
    expect(retry.status).toBe(202);
    await worker.idle();
    expect(await t.repos.documents.get(t.a.id, retry.body.id)).toMatchObject({ version: 3, isCurrent: true });
  });

  it('keep both stores a separate "(2)" document and both are searchable', async () => {
    const first = await upload('A', 'alpha notebook contents', 'notes.txt');
    await worker.idle();
    const both = await upload(
      'A',
      'beta notebook contents',
      'notes.txt?x'.replace('?x', ''),
      '/documents?keepBoth=true'
    );
    expect(both.status).toBe(202);
    await worker.idle();
    const doc = await t.repos.documents.get(t.a.id, both.body.id);
    expect(doc).toMatchObject({ name: 'notes (2).txt', version: 1, isCurrent: true, status: 'ready' });
    const texts = (await retrieve(t.repos, embedQ, t.a.id, 'notebook')).map((h) => h.text);
    expect(texts.some((x) => x.includes('alpha'))).toBe(true);
    expect(texts.some((x) => x.includes('beta'))).toBe(true);
    expect(await t.repos.documents.get(t.a.id, first.body.id)).toMatchObject({ isCurrent: true });
    // third copy gets (3)
    const third = await upload('A', 'gamma notebook contents', 'notes.txt', '/documents?keepBoth=true');
    expect((await t.repos.documents.get(t.a.id, third.body.id))?.name).toBe('notes (3).txt');
    await worker.idle();
  });

  it('replace validates: identical content, wrong type, bad file, and foreign ids', async () => {
    const v1 = await upload('A', 'same content here', 'same.txt');
    await worker.idle();
    const dup = await upload('A', 'same content here', 'same.txt', `/documents/${v1.body.id}/replace`);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('duplicate');
    const wrongType = await upload('A', '%PDF-1.4 x', 'same.pdf', `/documents/${v1.body.id}/replace`);
    expect(wrongType.status).toBe(415);
    const bad = await t.asUserA(request(app).post(`/documents/${v1.body.id}/replace`).field('a', 'b'));
    expect(bad.status).toBe(400);
    expect((await request(app).post(`/documents/${v1.body.id}/replace`)).status).toBe(401);
  });

  it('user B cannot replace A document (404) and nothing is created', async () => {
    const aDoc = await upload('A', 'private to a', 'private.txt');
    await worker.idle();
    const before = (await t.repos.documents.list(t.b.id)).length;
    const res = await upload('B', 'attacker content', 'private.txt', `/documents/${aDoc.body.id}/replace`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect((await t.repos.documents.list(t.b.id)).length).toBe(before);
    expect(await t.repos.documents.get(t.a.id, aDoc.body.id)).toMatchObject({ isCurrent: true });
    expect((await textsFor(t.b.id)).some((x) => x.includes('private to a'))).toBe(false);
  });
});
