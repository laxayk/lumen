import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestionWorker, type Parser } from '../jobs/ingestion-worker';
import { createLogger } from '../logger';
import { IngestError, type ParsedDocument } from '../ingest/types';
import { EMBEDDING_DIMENSIONS } from '../db/schema';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
const logs: string[] = [];
const logger = createLogger('info', new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }));

const parsedOf = (pages: string[][]): ParsedDocument => ({
  pages: pages.map((paras, i) => ({
    page: i + 1,
    blocks: paras.map((text) => ({ kind: 'text' as const, text }))
  }))
});
const okParse: Parser = async () =>
  parsedOf([['Alpha refund policy paragraph.'], ['Second page about shipping.']]);
const fakeEmbed = async (texts: string[]) => texts.map((_, i) => axisVector(i + 2));
const countTokens = async () => (s: string) => s.split(/\s+/).length;

function worker(over: Partial<ConstructorParameters<typeof IngestionWorker>[0]> = {}) {
  return new IngestionWorker({
    repos: t.repos,
    logger,
    embed: fakeEmbed,
    loadTokenCounter: countTokens,
    parse: okParse,
    ...over
  });
}

let n = 0;
async function newDoc(userId = t.a.id, name = `w-${++n}.pdf`) {
  return t.repos.documents.create(userId, {
    name,
    sha256: `w-sha-${n}`,
    mime: 'application/pdf',
    size: 5,
    file: Buffer.from('%PDF-fake')
  });
}
const chunkCount = (userId: string, id: string) => t.repos.chunks.countByDocument(userId, id);

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  logs.length = 0;
});

describe('ingestion worker', () => {
  it('while the embedding model is not loaded the progress label says it is being prepared', async () => {
    let ready = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const hasStarted = new Promise<void>((r) => (started = r));
    const w = worker({
      modelReady: () => ready,
      embed: async (texts) => {
        started();
        await gate;
        ready = true;
        return texts.map(() => axisVector(4));
      }
    });
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await hasStarted;
    expect(w.progress(t.a.id, d.id)?.label).toBe('Preparing the embedding model (first run only)');
    release();
    await w.idle();
  });

  it('happy path: chunks with embeddings exist, document is ready, current and searchable', async () => {
    const w = worker();
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await w.idle();
    const got = await t.repos.documents.get(t.a.id, d.id);
    expect(got).toMatchObject({ status: 'ready', isCurrent: true, pages: 2, error: null });
    expect(await chunkCount(t.a.id, d.id)).toBeGreaterThan(0);
    const hits = await t.repos.chunks.searchText(t.a.id, 'shipping');
    expect(hits.some((h) => h.documentId === d.id)).toBe(true);
    const [row] = await t.h
      .sql`select vector_dims(embedding) as dims from chunks where document_id = ${d.id} limit 1`;
    expect(row?.dims).toBe(EMBEDDING_DIMENSIONS);
  });

  it('embedding failure halfway leaves a failed document with a reason and zero chunks', async () => {
    let calls = 0;
    const w = worker({
      batchSize: 1,
      embed: async (texts) => {
        if (++calls === 2) throw new Error('SECRET_DOC_TEXT exploded');
        return texts.map(() => axisVector(3));
      }
    });
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await w.idle();
    const got = await t.repos.documents.get(t.a.id, d.id);
    expect(got?.status).toBe('failed');
    expect(got?.error).toMatch(/failed unexpectedly/);
    expect(got?.error).not.toContain('SECRET_DOC_TEXT');
    expect(got?.isCurrent).toBe(false);
    expect(await chunkCount(t.a.id, d.id)).toBe(0);
    expect(logs.join('')).not.toContain('SECRET_DOC_TEXT');
  });

  it('stores IngestError messages verbatim as the document error', async () => {
    const w = worker({
      parse: async () => {
        throw new IngestError('scanned', 'This PDF looks scanned (no text layer).');
      }
    });
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await w.idle();
    expect(await t.repos.documents.get(t.a.id, d.id)).toMatchObject({
      status: 'failed',
      error: 'This PDF looks scanned (no text layer).'
    });
  });

  it('fails with a clear reason when no chunk has text', async () => {
    const w = worker({ parse: async () => parsedOf([['   ']]) });
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await w.idle();
    const got = await t.repos.documents.get(t.a.id, d.id);
    expect(got?.status).toBe('failed');
    expect(got?.error).toMatch(/No readable text/);
  });

  it('a failed new version leaves the old version current and searchable', async () => {
    const old = await newDoc(t.a.id, 'versioned.pdf');
    const w = worker();
    w.enqueue(t.a.id, old.id);
    await w.idle();
    const v2 = await t.repos.documents.create(t.a.id, {
      name: 'versioned.pdf',
      sha256: 'v2-sha',
      mime: 'application/pdf',
      size: 5,
      file: Buffer.from('%PDF-v2'),
      version: 2
    });
    const bad = worker({ embed: async () => Promise.reject(new Error('x')) });
    bad.enqueue(t.a.id, v2.id);
    await bad.idle();
    expect((await t.repos.documents.get(t.a.id, v2.id))?.status).toBe('failed');
    expect(await t.repos.documents.get(t.a.id, old.id)).toMatchObject({ isCurrent: true, status: 'ready' });
    expect(await chunkCount(t.a.id, old.id)).toBeGreaterThan(0);
  });

  it('restart recovery: documents stuck in processing are re-queued and complete', async () => {
    const stuckA = await newDoc(t.a.id);
    const stuckB = await newDoc(t.b.id);
    // simulate a crash that left partial chunks behind
    await t.h.sql`insert into chunks (document_id, user_id, content, embedding)
      values (${stuckA.id}, ${t.a.id}, 'partial', ${JSON.stringify(axisVector(9))}::vector)`;
    const w = worker();
    expect(await w.recover()).toBeGreaterThanOrEqual(2);
    await w.idle();
    for (const [u, d] of [
      [t.a.id, stuckA.id],
      [t.b.id, stuckB.id]
    ] as const) {
      expect((await t.repos.documents.get(u, d))?.status).toBe('ready');
    }
    const contents = (await t.repos.chunks.listByDocument(t.a.id, stuckA.id)).map((c) => c.content);
    expect(contents).not.toContain('partial');
  });

  it('delete during processing aborts the job and nothing remains', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const hasStarted = new Promise<void>((r) => (started = r));
    const w = worker({
      embed: async (texts) => {
        started();
        await gate;
        return texts.map(() => axisVector(4));
      }
    });
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    await hasStarted;
    expect(w.progress(t.a.id, d.id)).toMatchObject({ stage: 'embedding', totalPages: 2 });
    w.cancel(t.a.id, d.id);
    expect(await t.repos.documents.delete(t.a.id, d.id)).toBe(true);
    release();
    await w.idle();
    expect(await t.repos.documents.get(t.a.id, d.id)).toBeUndefined();
    const left = await t.h.sql`select count(*)::int as n from chunks where document_id = ${d.id}`;
    expect(left[0]?.n).toBe(0);
  });

  it('a delete without cancel() is still noticed between batches', async () => {
    let calls = 0;
    const d = await newDoc();
    const w = worker({
      batchSize: 1,
      parse: async () => parsedOf([['one two'], ['three four'], ['five six']]),
      embed: async (texts) => {
        if (++calls === 1) await t.repos.documents.delete(t.a.id, d.id);
        return texts.map(() => axisVector(5));
      }
    });
    w.enqueue(t.a.id, d.id);
    await w.idle();
    expect(calls).toBe(1);
    expect(await t.repos.documents.get(t.a.id, d.id)).toBeUndefined();
  });

  it('two uploads at once both complete; concurrency limit is respected', async () => {
    let active = 0;
    let peak = 0;
    const slowEmbed = async (texts: string[]) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 30));
      active--;
      return texts.map(() => axisVector(6));
    };
    const one = worker({ embed: slowEmbed });
    const d1 = await newDoc();
    const d2 = await newDoc(t.b.id);
    one.enqueue(t.a.id, d1.id);
    one.enqueue(t.b.id, d2.id);
    await one.idle();
    expect(peak).toBe(1);
    expect((await t.repos.documents.get(t.a.id, d1.id))?.status).toBe('ready');
    expect((await t.repos.documents.get(t.b.id, d2.id))?.status).toBe('ready');
    // chunks are owned by the right user
    expect(await chunkCount(t.b.id, d2.id)).toBeGreaterThan(0);
    expect(await chunkCount(t.a.id, d2.id)).toBe(0);
  });

  it('ignores duplicate enqueue and documents already settled', async () => {
    const w = worker();
    const d = await newDoc();
    w.enqueue(t.a.id, d.id);
    w.enqueue(t.a.id, d.id);
    await w.idle();
    const before = await chunkCount(t.a.id, d.id);
    w.enqueue(t.a.id, d.id); // already ready: must not wipe chunks
    await w.idle();
    expect(await chunkCount(t.a.id, d.id)).toBe(before);
    expect((await t.repos.documents.get(t.a.id, d.id))?.status).toBe('ready');
  });
});
