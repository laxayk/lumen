import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { apiErrorSchema, documentListSchema, documentSchema, uploadResponseSchema } from '@lumen/shared';
import { createApp } from '../app';
import type { IngestionQueue } from '../jobs/ingestion-queue';
import { createLogger } from '../logger';
import { createHarness, type Harness } from './helpers/harness';

let t: Harness;
const calls: Array<[string, string]> = [];
let queueFails = false;
const queue: IngestionQueue = {
  enqueue(userId, documentId) {
    if (queueFails) throw new Error('boom');
    calls.push([userId, documentId]);
  }
};
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));

function app(uploadRateLimit?: { limit: number; windowMs: number }) {
  return createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    ingestion: queue,
    uploadRateLimit: uploadRateLimit ?? { limit: 1000, windowMs: 60_000 }
  });
}

const pdf = (body = 'one') => Buffer.from(`%PDF-1.4\n% ${body}\n%%EOF`);
const docCount = async (userId: string) => (await t.repos.documents.list(userId)).length;

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  calls.length = 0;
  queueFails = false;
});

describe('POST /documents', () => {
  it('requires a session', async () => {
    const res = await request(app()).post('/documents').attach('file', pdf(), 'x.pdf');
    expect(res.status).toBe(401);
  });

  it('accepts a PDF: 202, processing, stored, enqueued with the owner id', async () => {
    const before = await docCount(t.a.id);
    const res = await t.asUserA(
      request(app()).post('/documents').attach('file', pdf('accepted'), 'Q3 Report.pdf')
    );
    expect(res.status).toBe(202);
    const body = uploadResponseSchema.parse(res.body);
    expect(body.status).toBe('processing');
    expect(calls).toEqual([[t.a.id, body.id]]);
    expect(await docCount(t.a.id)).toBe(before + 1);
    const stored = await t.repos.documents.getFile(t.a.id, body.id);
    expect(stored?.equals(pdf('accepted'))).toBe(true);

    const list = documentListSchema.parse((await t.asUserA(request(app()).get('/documents'))).body);
    const row = list.documents.find((d) => d.id === body.id);
    expect(row).toMatchObject({
      name: 'Q3 Report.pdf',
      status: 'processing',
      mime: 'application/pdf',
      version: 1
    });
    expect(row).not.toHaveProperty('file');
    const detail = documentSchema.parse((await t.asUserA(request(app()).get(`/documents/${body.id}`))).body);
    expect(detail.id).toBe(body.id);
  });

  it('accepts txt, md and docx with matching bytes; keeps unicode names', async () => {
    const a = app();
    const txt = await t.asUserA(
      request(a).post('/documents').attach('file', Buffer.from('plain notes'), 'notes.txt')
    );
    const md = await t.asUserA(
      request(a).post('/documents').attach('file', Buffer.from('# Titel\nÜber uns'), 'Über.md')
    );
    const docx = await t.asUserA(
      request(a)
        .post('/documents')
        .attach(
          'file',
          Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from('word/document.xml')]),
          'a.docx'
        )
    );
    expect([txt.status, md.status, docx.status]).toEqual([202, 202, 202]);
    const detail = await t.asUserA(request(a).get(`/documents/${md.body.id}`));
    expect(detail.body.name).toBe('Über.md');
    expect(detail.body.mime).toBe('text/markdown');
  });

  it('rejects a disguised executable and mismatched types with 415 and creates no row', async () => {
    const before = await docCount(t.a.id);
    const a = app();
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]);
    const cases: Array<[Buffer, string]> = [
      [exe, 'invoice.pdf'],
      [exe, 'setup.exe'],
      [pdf(), 'actually-a-pdf.docx'],
      [Buffer.from('PK\x03\x04 zip but not word'), 'x.docx'],
      [Buffer.concat([Buffer.from('text'), Buffer.from([0]), Buffer.from('binary')]), 'bin.txt'],
      [Buffer.alloc(0), 'empty.pdf']
    ];
    for (const [buf, name] of cases) {
      const res = await t.asUserA(request(a).post('/documents').attach('file', buf, name));
      expect(res.status, name).toBe(415);
      expect(apiErrorSchema.parse(res.body).error.code).toBe('unsupported_type');
    }
    expect(await docCount(t.a.id)).toBe(before);
    expect(calls).toHaveLength(0);
  });

  it('rejects files over 10 MB with 413 and creates no row', async () => {
    const before = await docCount(t.a.id);
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024, 65)]);
    const res = await t.asUserA(request(app()).post('/documents').attach('file', big, 'big.pdf'));
    expect(res.status).toBe(413);
    expect(apiErrorSchema.parse(res.body).error.code).toBe('payload_too_large');
    expect(await docCount(t.a.id)).toBe(before);
  });

  it('rejects a missing file and a wrong field name with 400', async () => {
    const none = await t.asUserA(request(app()).post('/documents').field('x', 'y'));
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe('file_required');
    const wrong = await t.asUserA(request(app()).post('/documents').attach('upload', pdf(), 'a.pdf'));
    expect(wrong.status).toBe(400);
    const json = await t.asUserA(request(app()).post('/documents').send({ a: 1 }));
    expect(json.status).toBe(400);
  });

  it('duplicate content returns 409 pointing at the existing document', async () => {
    const a = app();
    const first = await t.asUserA(request(a).post('/documents').attach('file', pdf('dupe'), 'dupe.pdf'));
    expect(first.status).toBe(202);
    const again = await t.asUserA(request(a).post('/documents').attach('file', pdf('dupe'), 'renamed.pdf'));
    expect(again.status).toBe(409);
    expect(apiErrorSchema.parse(again.body).error).toMatchObject({
      code: 'duplicate',
      documentId: first.body.id
    });
    // another user may upload the same bytes: dedupe is per user
    const other = await t.asUserB(request(a).post('/documents').attach('file', pdf('dupe'), 'dupe.pdf'));
    expect(other.status).toBe(202);
  });

  it('same name with different content asks for a replace', async () => {
    const a = app();
    const first = await t.asUserA(request(a).post('/documents').attach('file', pdf('v1'), 'policy.pdf'));
    const res = await t.asUserA(request(a).post('/documents').attach('file', pdf('v2'), 'policy.pdf'));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'replace_required', documentId: first.body.id });
  });

  it('marks the document failed and returns 503 when the queue is down', async () => {
    queueFails = true;
    const res = await t.asUserA(request(app()).post('/documents').attach('file', pdf('qdown'), 'qdown.pdf'));
    expect(res.status).toBe(503);
    const row = await t.repos.documents.findLatestByName(t.a.id, 'qdown.pdf');
    expect(row).toMatchObject({ status: 'failed' });
    expect(row?.error).toBeTruthy();
    // retrying the same file after the outage works (failed rows do not block)
    queueFails = false;
    const retry = await t.asUserA(
      request(app()).post('/documents').attach('file', pdf('qdown'), 'qdown.pdf')
    );
    expect(retry.status).toBe(202);
    const latest = await t.repos.documents.findLatestByName(t.a.id, 'qdown.pdf');
    expect(latest?.version).toBe(2);
  });

  it('rate limits uploads per user, not globally', async () => {
    const a = app({ limit: 2, windowMs: 60_000 });
    const up = (as: 'A' | 'B', n: number) => {
      const r = request(a)
        .post('/documents')
        .attach('file', pdf(`rl-${as}-${n}`), `rl-${as}-${n}.pdf`);
      return as === 'A' ? t.asUserA(r) : t.asUserB(r);
    };
    expect((await up('A', 1)).status).toBe(202);
    expect((await up('A', 2)).status).toBe(202);
    const blocked = await up('A', 3);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect((await up('B', 1)).status).toBe(202);
  });
});

describe('GET /documents isolation', () => {
  it('B sees only B documents; A document id is a 404 for B (not 403)', async () => {
    const a = app();
    const listB = documentListSchema.parse((await t.asUserB(request(a).get('/documents'))).body);
    expect(listB.documents.length).toBeGreaterThan(0);
    expect(listB.documents.map((d) => d.id)).not.toContain(t.a.documentId);
    const foreign = await t.asUserB(request(a).get(`/documents/${t.a.documentId}`));
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual({ error: { code: 'not_found', message: 'Document not found' } });
    const missing = await t.asUserB(request(a).get('/documents/00000000-0000-4000-8000-000000000000'));
    expect(missing.body).toEqual(foreign.body);
    const junk = await t.asUserB(request(a).get('/documents/not-a-uuid'));
    expect(junk.status).toBe(404);
    expect((await request(a).get('/documents')).status).toBe(401);
  });

  it('hides superseded versions from the list', async () => {
    const r = t.repos.documents;
    const v2 = await r.create(t.b.id, {
      name: t.b.documentId ? 'b-report.pdf' : '',
      sha256: 'sha-b2',
      mime: 'application/pdf',
      size: 3,
      file: Buffer.from('v2'),
      version: 2
    });
    await r.activateVersion(t.b.id, v2.id);
    const list = documentListSchema.parse((await t.asUserB(request(app()).get('/documents'))).body);
    expect(list.documents.map((d) => d.id)).toContain(v2.id);
    expect(list.documents.map((d) => d.id)).not.toContain(t.b.documentId);
  });
});
