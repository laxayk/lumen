import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chunkContextSchema } from '@lumen/shared';
import { createApp } from '../app';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
let docId: string;
let ids: string[] = [];
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  t = await createHarness();
  app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
    checkDb: async () => true,
    repos: t.repos
  });
  const d = await t.repos.documents.create(t.a.id, {
    name: 'ctx.pdf',
    sha256: 'ctx',
    mime: 'application/pdf',
    size: 1,
    file: Buffer.from('x')
  });
  docId = d.id;
  await t.repos.chunks.insertMany(
    t.a.id,
    d.id,
    [0, 1, 2, 3].map((i) => ({
      position: i,
      page: i + 1,
      section: i === 2 ? '§ 9.2' : null,
      kind: i === 2 ? ('table' as const) : ('text' as const),
      content: i === 2 ? 'Region | Q3\nEMEA | $31.7M' : `chunk ${i}`,
      embedding: axisVector(i)
    }))
  );
  await t.repos.documents.activateVersion(t.a.id, d.id);
  ids = (await t.repos.chunks.listByDocument(t.a.id, d.id)).map((c) => c.id);
});
afterAll(async () => {
  await t.close();
});

const ctx = (as: 'A' | 'B', doc: string, chunk: string) => {
  const r = request(app).get(`/documents/${doc}/chunks/${chunk}/context`);
  return as === 'A' ? t.asUserA(r) : t.asUserB(r);
};

describe('GET /documents/:id/chunks/:chunkId/context', () => {
  it('returns previous, cited and next chunk in order with the cited one marked', async () => {
    const res = await ctx('A', docId, ids[1]!);
    expect(res.status).toBe(200);
    const body = chunkContextSchema.parse(res.body);
    expect(body).toMatchObject({ documentId: docId, documentName: 'ctx.pdf', version: 1 });
    expect(body.chunks.map((c) => c.position)).toEqual([0, 1, 2]);
    expect(body.chunks.map((c) => c.cited)).toEqual([false, true, false]);
    expect(res.body).not.toHaveProperty('chunks.0.embedding');
  });

  it('first and last chunks return only the existing neighbour', async () => {
    const first = await ctx('A', docId, ids[0]!);
    expect(first.body.chunks.map((c: { position: number }) => c.position)).toEqual([0, 1]);
    expect(first.body.chunks[0].cited).toBe(true);
    const last = await ctx('A', docId, ids[3]!);
    expect(last.body.chunks.map((c: { position: number }) => c.position)).toEqual([2, 3]);
    expect(last.body.chunks[1].cited).toBe(true);
  });

  it('keeps tables as tables (rows and header text intact)', async () => {
    const res = await ctx('A', docId, ids[2]!);
    const table = res.body.chunks.find((c: { kind: string }) => c.kind === 'table');
    expect(table).toMatchObject({ text: 'Region | Q3\nEMEA | $31.7M', section: '§ 9.2', cited: true });
  });

  it('single passage endpoint returns just the chunk', async () => {
    const res = await t.asUserA(request(app).get(`/documents/${docId}/chunks/${ids[1]}`));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: ids[1], position: 1, text: 'chunk 1' });
  });

  it('is 404 for foreign documents and chunks, mismatched ids, junk ids and anonymous callers', async () => {
    const notFound = { error: { code: 'not_found', message: 'Passage not found' } };
    expect((await ctx('B', docId, ids[1]!)).body).toEqual(notFound);
    expect((await t.asUserB(request(app).get(`/documents/${docId}/chunks/${ids[1]}`))).status).toBe(404);
    // A's own chunk id under a different (own) document id
    expect((await ctx('A', t.a.documentId, ids[1]!)).status).toBe(404);
    // B's chunk id requested by A
    expect((await ctx('A', t.b.documentId, t.b.chunkId)).status).toBe(404);
    expect((await ctx('A', docId, '00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await ctx('A', 'nope', 'nope')).status).toBe(404);
    expect((await request(app).get(`/documents/${docId}/chunks/${ids[1]}/context`)).status).toBe(401);
  });
});
