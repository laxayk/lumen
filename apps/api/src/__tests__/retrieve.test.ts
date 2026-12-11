import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { retrieve } from '../rag/retrieve';
import { EMBEDDING_DIMENSIONS } from '../db/schema';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
// Fake query embedder: a fixed direction per query string (tests control similarity via axes).
const axisOf: Record<string, number> = { 'refund policy': 0, 'clause 7.4(b)': 50, 'unrelated words': 60 };
const embed = async (q: string) => axisVector(axisOf[q] ?? 100);

/** Vector near `axis` with a controllable angle: cosine to axisVector(axis) = cos. */
function tilted(axis: number, cos: number): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  v[axis] = cos;
  v[(axis + 1) % EMBEDDING_DIMENSIONS] = Math.sqrt(1 - cos * cos);
  return v;
}

async function addDoc(
  userId: string,
  name: string,
  rows: Array<{ content: string; embedding: number[] }>,
  version = 1
) {
  const d = await t.repos.documents.create(userId, {
    name,
    sha256: `${name}-${version}-${Math.random()}`,
    mime: 'application/pdf',
    size: 1,
    file: Buffer.from('x'),
    version
  });
  await t.repos.chunks.insertMany(
    userId,
    d.id,
    rows.map((r, i) => ({ position: i, page: i + 1, kind: 'text' as const, ...r }))
  );
  await t.repos.documents.activateVersion(userId, d.id);
  return d;
}

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('retrieve (hybrid)', () => {
  it('returns RetrievedChunk shape with raw cosine and keyword flag', async () => {
    const hits = await retrieve(t.repos, embed, t.a.id, 'refund policy');
    expect(hits[0]).toMatchObject({
      id: t.a.chunkId,
      userId: t.a.id,
      documentId: t.a.documentId,
      documentName: 'a-report.pdf',
      version: 1,
      page: 1,
      kind: 'text',
      keywordHit: true
    });
    expect(hits[0]?.cosine).toBeCloseTo(1, 5);
    expect(hits[0]?.text).toContain('secret-a');
  });

  it('never returns another user chunk, even if it is a near-identical, closer match', async () => {
    const content = 'The refund policy allows returns within thirty days.';
    await addDoc(t.a.id, 'a-twin.pdf', [{ content, embedding: tilted(0, 0.9) }]);
    const bTwin = await addDoc(t.b.id, 'b-twin.pdf', [{ content, embedding: axisVector(0) }]); // exact match for B
    const hits = await retrieve(t.repos, embed, t.a.id, 'refund policy');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.userId === t.a.id)).toBe(true);
    expect(hits.map((h) => h.documentId)).not.toContain(bTwin.id);
    const forB = await retrieve(t.repos, embed, t.b.id, 'refund policy');
    expect(forB.every((h) => h.userId === t.b.id)).toBe(true);
  });

  it('is not starved when other users own all the nearest vectors (filtered HNSW)', async () => {
    const rows = Array.from({ length: 150 }, (_, i) => ({
      content: `crowd chunk ${i} nothing relevant`,
      embedding: tilted(70, 0.999)
    }));
    await addDoc(t.b.id, 'crowd.pdf', rows);
    await addDoc(t.a.id, 'faraway.pdf', [{ content: 'a quiet passage', embedding: tilted(70, 0.3) }]);
    const hits = await retrieve(t.repos, async () => axisVector(70), t.a.id, 'zzz');
    expect(hits.some((h) => h.documentName === 'faraway.pdf')).toBe(true);
  });

  it('exact term: a keyword-only match ranks in the top results and still gets a cosine', async () => {
    const d = await addDoc(t.a.id, 'contract.pdf', [
      { content: 'Payment terms are net thirty.', embedding: tilted(10, 0.95) },
      { content: 'See clause 7.4(b) for termination rights.', embedding: tilted(200, 0.1) },
      { content: 'Unrelated boilerplate text.', embedding: tilted(11, 0.9) }
    ]);
    const hits = await retrieve(t.repos, embed, t.a.id, 'clause 7.4(b)');
    const idx = hits.findIndex((h) => h.documentId === d.id && h.text.includes('7.4(b)'));
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBeLessThan(3);
    expect(hits[idx]?.keywordHit).toBe(true);
    expect(typeof hits[idx]?.cosine).toBe('number');
  });

  it('semantic: a vector-only match is returned without a keyword flag', async () => {
    const d = await addDoc(t.a.id, 'semantic.pdf', [
      { content: 'Money back guarantee within a month.', embedding: tilted(0, 0.97) }
    ]);
    const hits = await retrieve(t.repos, embed, t.a.id, 'refund policy', { documentIds: [d.id] });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.keywordHit).toBe(false);
    expect(hits[0]?.cosine).toBeGreaterThan(0.9);
  });

  it('scope: only the selected documents; foreign document ids match nothing', async () => {
    const hits = await retrieve(t.repos, embed, t.a.id, 'refund policy', { documentIds: [t.a.documentId] });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.documentId === t.a.documentId)).toBe(true);
    expect(
      await retrieve(t.repos, embed, t.a.id, 'refund policy', { documentIds: [t.b.documentId] })
    ).toEqual([]);
  });

  it('only current chunks: a superseded version and an unfinished new version are not returned', async () => {
    const v1 = await addDoc(t.a.id, 'versioned.pdf', [
      { content: 'OLDVERSION pricing is ten dollars', embedding: axisVector(120) }
    ]);
    const v2 = await t.repos.documents.create(t.a.id, {
      name: 'versioned.pdf',
      sha256: 'ver-2',
      mime: 'application/pdf',
      size: 1,
      file: Buffer.from('x'),
      version: 2
    });
    await t.repos.chunks.insertMany(t.a.id, v2.id, [
      {
        position: 0,
        page: 1,
        kind: 'text',
        content: 'NEWVERSION pricing is twelve dollars',
        embedding: axisVector(120)
      }
    ]);
    const q = async () => axisVector(120);
    let texts = (await retrieve(t.repos, q, t.a.id, 'pricing')).map((h) => h.text);
    expect(texts.some((x) => x.includes('OLDVERSION'))).toBe(true); // old keeps answering until the swap
    expect(texts.some((x) => x.includes('NEWVERSION'))).toBe(false); // not current yet
    await t.repos.documents.activateVersion(t.a.id, v2.id);
    texts = (await retrieve(t.repos, q, t.a.id, 'pricing')).map((h) => h.text);
    expect(texts.some((x) => x.includes('NEWVERSION'))).toBe(true);
    expect(texts.some((x) => x.includes('OLDVERSION'))).toBe(false);
    expect(v1.id).not.toBe(v2.id);
  });

  it('returns at most FINAL_TOP_K (6) and handles empty or punctuation-only queries', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      content: `bulk item number ${i} alpha`,
      embedding: tilted(130, 0.99 - i * 0.001)
    }));
    await addDoc(t.a.id, 'bulk.pdf', rows);
    const hits = await retrieve(t.repos, async () => axisVector(130), t.a.id, 'alpha');
    expect(hits).toHaveLength(6);
    expect(await retrieve(t.repos, embed, t.a.id, '   ')).toEqual([]);
    expect(Array.isArray(await retrieve(t.repos, embed, t.a.id, '?!'))).toBe(true);
  });

  it('indexes are usable: HNSW and GIN appear in the plans when seq scans are disabled', async () => {
    const vec = JSON.stringify(axisVector(0));
    const plan = async (q: string) =>
      (
        await t.h.sql.begin(async (tx) => {
          await tx.unsafe('set local enable_seqscan = off');
          return tx.unsafe(`explain ${q}`);
        })
      )
        .map((r) => String(r['QUERY PLAN']))
        .join('\n');
    // Unfiltered: the HNSW index serves nearest-neighbour ordering.
    const v = await plan(`select id from chunks order by embedding <=> '${vec}'::vector limit 20`);
    expect(v).toMatch(/chunks_embedding_hnsw_idx/);
    // Filtered by user + is_current the planner may prefer the (user_id, is_current) btree and sort
    // exactly (no recall loss). Either way no sequential scan is required.
    const f = await plan(
      `select id from chunks where user_id = '${t.a.id}' and is_current order by embedding <=> '${vec}'::vector limit 20`
    );
    expect(f).toMatch(/chunks_user_current_idx|chunks_embedding_hnsw_idx/);
    expect(f).not.toMatch(/Seq Scan on chunks\s/);
    const g = await plan(
      `select id from chunks where tsv @@ to_tsquery('simple','refund') and user_id = '${t.a.id}'`
    );
    expect(g).toMatch(/chunks_tsv_gin_idx/);
  });
});
