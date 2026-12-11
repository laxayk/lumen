import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { chunks, documents } from '../db/schema';

export type ChunkRow = Omit<typeof chunks.$inferSelect, 'tsv' | 'embedding'>;
export type ChunkHit = ChunkRow & { score: number; documentName: string; documentVersion: number };

export type NewChunk = {
  position: number;
  page?: number | null;
  section?: string | null;
  kind: 'text' | 'table';
  content: string;
  embedding: number[];
};

export type SearchOptions = { limit?: number; documentIds?: string[] };

const cols = {
  id: chunks.id,
  documentId: chunks.documentId,
  userId: chunks.userId,
  isCurrent: chunks.isCurrent,
  position: chunks.position,
  page: chunks.page,
  section: chunks.section,
  kind: chunks.kind,
  content: chunks.content
};

const docCols = { documentName: documents.name, documentVersion: documents.version };

/** Split free text into safe tokens (letters/digits of any script) for an OR tsquery. */
export function toOrTsQuery(text: string): string | null {
  const tokens = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}\p{M}]{2,64}/gu) ?? [])].slice(0, 32);
  return tokens.length > 0 ? tokens.join(' | ') : null;
}

const INSERT_BATCH = 200;

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function insertBatched(
  tx: Tx,
  userId: string,
  documentId: string,
  rows: NewChunk[],
  replace: boolean
): Promise<number> {
  const [doc] = await tx
    .select({ isCurrent: documents.isCurrent })
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.id, documentId)))
    .limit(1);
  if (!doc) throw notFound('Document not found');
  if (replace) {
    await tx.delete(chunks).where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId)));
  }
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    await tx
      .insert(chunks)
      .values(
        rows.slice(i, i + INSERT_BATCH).map((r) => ({ ...r, userId, documentId, isCurrent: doc.isCurrent }))
      );
  }
  return rows.length;
}

export function chunksRepo(db: Db) {
  return {
    /** The document must belong to the user, otherwise nothing is written (404). */
    async insertMany(userId: string, documentId: string, rows: NewChunk[]): Promise<number> {
      if (rows.length === 0) return 0;
      return db.transaction((tx) => insertBatched(tx, userId, documentId, rows, false));
    },
    /**
     * Ingestion write: in ONE transaction remove any earlier chunks of this document (e.g. from an
     * interrupted run) and insert the new ones. Either all chunks exist afterwards or none changed.
     */
    async replaceForDocument(userId: string, documentId: string, rows: NewChunk[]): Promise<number> {
      return db.transaction((tx) => insertBatched(tx, userId, documentId, rows, true));
    },
    async get(userId: string, id: string): Promise<ChunkRow | undefined> {
      const [row] = await db
        .select(cols)
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.id, id)))
        .limit(1);
      return row;
    },
    /**
     * The chunk plus its previous and next chunk in the same document, in order.
     * Undefined when the chunk is not the user's or does not belong to that document.
     */
    async getWithNeighbours(
      userId: string,
      documentId: string,
      chunkId: string
    ): Promise<ChunkRow[] | undefined> {
      const [target] = await db
        .select(cols)
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId), eq(chunks.id, chunkId)))
        .limit(1);
      if (!target) return undefined;
      return db
        .select(cols)
        .from(chunks)
        .where(
          and(
            eq(chunks.userId, userId),
            eq(chunks.documentId, documentId),
            sql`${chunks.position} between ${target.position - 1} and ${target.position + 1}`
          )
        )
        .orderBy(asc(chunks.position));
    },
    async listByDocument(userId: string, documentId: string): Promise<ChunkRow[]> {
      return db
        .select(cols)
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId)))
        .orderBy(asc(chunks.position));
    },
    async countByDocument(userId: string, documentId: string): Promise<number> {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId)));
      return row?.n ?? 0;
    },
    async countTablesByDocument(userId: string, documentId: string): Promise<number> {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId), eq(chunks.kind, 'table')));
      return row?.n ?? 0;
    },
    /** Table chunks per document, for the library list (one query for many documents). */
    async countTablesByDocuments(userId: string, documentIds: string[]): Promise<Map<string, number>> {
      if (documentIds.length === 0) return new Map();
      const rows = await db
        .select({ id: chunks.documentId, n: sql<number>`count(*)::int` })
        .from(chunks)
        .where(
          and(eq(chunks.userId, userId), eq(chunks.kind, 'table'), inArray(chunks.documentId, documentIds))
        )
        .groupBy(chunks.documentId);
      return new Map(rows.map((r) => [r.id, r.n]));
    },
    /** Remove partial chunks of a failed ingest. */
    async deleteByDocument(userId: string, documentId: string): Promise<number> {
      const rows = await db
        .delete(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.documentId, documentId)))
        .returning({ id: chunks.id });
      return rows.length;
    },
    /**
     * Cosine similarity (1 = identical) over the user's current chunks only.
     * Runs with pgvector iterative scans so the user/current filter cannot starve the HNSW
     * result list when other users hold most of the nearest vectors.
     */
    async searchVector(userId: string, embedding: number[], opts: SearchOptions = {}): Promise<ChunkHit[]> {
      const vec = JSON.stringify(embedding);
      const score = sql<number>`1 - (${chunks.embedding} <=> ${vec}::vector)`;
      return db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('hnsw.iterative_scan', 'strict_order', true)`);
        return tx
          .select({ ...cols, score, ...docCols })
          .from(chunks)
          .innerJoin(documents, and(eq(documents.id, chunks.documentId), eq(documents.userId, userId)))
          .where(
            and(
              eq(chunks.userId, userId),
              eq(chunks.isCurrent, true),
              opts.documentIds ? inArray(chunks.documentId, opts.documentIds) : undefined
            )
          )
          .orderBy(sql`${chunks.embedding} <=> ${vec}::vector`)
          .limit(opts.limit ?? 20);
      });
    },
    /** Raw cosine similarity of the query vector against specific chunks (the user's current ones only). */
    async cosineScores(
      userId: string,
      embedding: number[],
      chunkIds: string[]
    ): Promise<Map<string, number>> {
      if (chunkIds.length === 0) return new Map();
      const vec = JSON.stringify(embedding);
      const rows = await db
        .select({ id: chunks.id, score: sql<number>`1 - (${chunks.embedding} <=> ${vec}::vector)` })
        .from(chunks)
        .where(and(eq(chunks.userId, userId), eq(chunks.isCurrent, true), inArray(chunks.id, chunkIds)));
      return new Map(rows.map((r) => [r.id, Number(r.score)]));
    },
    /** Keyword search (OR of the query's words) over the user's current chunks only. */
    async searchText(userId: string, query: string, opts: SearchOptions = {}): Promise<ChunkHit[]> {
      const q = toOrTsQuery(query);
      if (!q) return [];
      const tsq = sql`to_tsquery('simple', ${q})`;
      const score = sql<number>`ts_rank_cd(${chunks.tsv}, ${tsq})`;
      return db
        .select({ ...cols, score, ...docCols })
        .from(chunks)
        .innerJoin(documents, and(eq(documents.id, chunks.documentId), eq(documents.userId, userId)))
        .where(
          and(
            eq(chunks.userId, userId),
            eq(chunks.isCurrent, true),
            sql`${chunks.tsv} @@ ${tsq}`,
            opts.documentIds ? inArray(chunks.documentId, opts.documentIds) : undefined
          )
        )
        .orderBy(sql`${score} desc`)
        .limit(opts.limit ?? 20);
    }
  };
}
