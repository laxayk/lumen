import { and, desc, eq, getTableColumns, gt, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { chunks, conversations, documents, messageCitations, messages } from '../db/schema';

const { file: _file, ...metaColumns } = getTableColumns(documents);
export type DocumentRow = typeof documents.$inferSelect;
export type DocumentMeta = Omit<DocumentRow, 'file'>;

/** Thrown by `create` when a unique index rejects the row (concurrent identical or same-name upload). */
export class UniqueConflict extends Error {
  constructor(public readonly constraint: string) {
    super(`unique violation: ${constraint}`);
    this.name = 'UniqueConflict';
  }
}

function uniqueViolation(err: unknown): string | undefined {
  // Drizzle wraps driver errors; the Postgres error is on `cause` (or the error itself).
  for (const e of [err, (err as { cause?: unknown })?.cause]) {
    const pg = e as { code?: string; constraint_name?: string } | undefined;
    if (pg?.code === '23505') return pg.constraint_name ?? 'unknown';
  }
  return undefined;
}

export type NewDocument = {
  name: string;
  sha256: string;
  mime: string;
  size: number;
  file: Buffer;
  pages?: number | null;
  version?: number;
  isCurrent?: boolean;
  status?: DocumentRow['status'];
};

export type DocumentPatch = Partial<
  Pick<
    DocumentRow,
    | 'status'
    | 'error'
    | 'pages'
    | 'emptyPages'
    | 'lowConfidencePages'
    | 'summary'
    | 'suggestedQuestions'
    | 'injectionFlags'
  >
>;

export function documentsRepo(db: Db) {
  return {
    async create(userId: string, input: NewDocument): Promise<DocumentMeta> {
      try {
        const [row] = await db
          .insert(documents)
          .values({ ...input, userId })
          .returning(metaColumns);
        return row!;
      } catch (err) {
        const constraint = uniqueViolation(err);
        if (constraint) throw new UniqueConflict(constraint);
        throw err;
      }
    },
    /** Metadata only (never the file bytes). */
    async get(userId: string, id: string): Promise<DocumentMeta | undefined> {
      const [row] = await db
        .select(metaColumns)
        .from(documents)
        .where(and(eq(documents.userId, userId), eq(documents.id, id)))
        .limit(1);
      return row;
    },
    async getFile(userId: string, id: string): Promise<Buffer | null | undefined> {
      const [row] = await db
        .select({ file: documents.file })
        .from(documents)
        .where(and(eq(documents.userId, userId), eq(documents.id, id)))
        .limit(1);
      return row?.file;
    },
    /** All of the user's documents (every version), newest first. */
    async list(userId: string): Promise<DocumentMeta[]> {
      return db
        .select(metaColumns)
        .from(documents)
        .where(eq(documents.userId, userId))
        .orderBy(desc(documents.createdAt));
    },
    /**
     * What counts against the user's quota: current and in-flight documents. Superseded versions and
     * failed attempts have released their file and are not counted.
     */
    async usage(userId: string): Promise<{ count: number; bytes: number }> {
      const [row] = await db
        .select({
          count: sql<number>`count(*)::int`,
          bytes: sql<number>`coalesce(sum(${documents.size}), 0)::float8`
        })
        .from(documents)
        .where(
          and(
            eq(documents.userId, userId),
            sql`(${documents.isCurrent} or ${documents.status} = 'processing')`
          )
        );
      return { count: row?.count ?? 0, bytes: Number(row?.bytes ?? 0) };
    },
    /** System-level backstop (all users): number of current or in-flight documents. */
    async countLiveAll(): Promise<number> {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(documents)
        .where(sql`(${documents.isCurrent} or ${documents.status} = 'processing')`);
      return row?.n ?? 0;
    },
    /** System-level backstop (all users): stored bytes of current or in-flight documents (free DB size). */
    async liveBytesAll(): Promise<number> {
      const [row] = await db
        .select({ bytes: sql<number>`coalesce(sum(${documents.size}), 0)::float8` })
        .from(documents)
        .where(sql`(${documents.isCurrent} or ${documents.status} = 'processing')`);
      return Number(row?.bytes ?? 0);
    },
    async findBySha256(userId: string, sha256: string): Promise<DocumentMeta | undefined> {
      const [row] = await db
        .select(metaColumns)
        .from(documents)
        .where(and(eq(documents.userId, userId), eq(documents.sha256, sha256)))
        .orderBy(desc(documents.createdAt))
        .limit(1);
      return row;
    },
    /** Highest version stored under this name for this user. */
    async findLatestByName(userId: string, name: string): Promise<DocumentMeta | undefined> {
      const [row] = await db
        .select(metaColumns)
        .from(documents)
        .where(and(eq(documents.userId, userId), eq(documents.name, name)))
        .orderBy(desc(documents.version))
        .limit(1);
      return row;
    },
    async update(userId: string, id: string, patch: DocumentPatch): Promise<DocumentMeta | undefined> {
      if (Object.keys(patch).length === 0) return this.get(userId, id);
      const [row] = await db
        .update(documents)
        .set(patch)
        .where(and(eq(documents.userId, userId), eq(documents.id, id)))
        .returning(metaColumns);
      return row;
    },
    /** Documents still marked processing (for re-queue on restart); only this user's. */
    async listProcessing(userId: string): Promise<DocumentMeta[]> {
      return db
        .select(metaColumns)
        .from(documents)
        .where(and(eq(documents.userId, userId), eq(documents.status, 'processing')));
    },
    /** Count one more ingestion start for a document still processing; returns the new count. */
    async incrementAttempts(userId: string, id: string): Promise<number | undefined> {
      const [row] = await db
        .update(documents)
        .set({ ingestAttempts: sql`${documents.ingestAttempts} + 1` })
        .where(and(eq(documents.userId, userId), eq(documents.id, id), eq(documents.status, 'processing')))
        .returning({ n: documents.ingestAttempts });
      return row?.n;
    },
    /**
     * System-level (all users): ids of documents stuck in 'processing'. Used ONLY by the boot-time
     * recovery in jobs/ to re-queue interrupted ingestions; never reachable from a route.
     */
    async listAllProcessing(): Promise<Array<{ id: string; userId: string }>> {
      return db
        .select({ id: documents.id, userId: documents.userId })
        .from(documents)
        .where(eq(documents.status, 'processing'));
    },
    /**
     * Atomic version swap (one transaction): older versions of the same name lose their chunks
     * and file and stop being current; the new version and its chunks become current and ready.
     */
    async activateVersion(userId: string, id: string): Promise<DocumentMeta | undefined> {
      return db.transaction(async (tx) => {
        const [target] = await tx
          .select({ name: documents.name, version: documents.version })
          .from(documents)
          .where(and(eq(documents.userId, userId), eq(documents.id, id)))
          .limit(1);
        if (!target) return undefined;
        // Refuse a stale activation (e.g. a re-queued job for an old version): a newer, non-failed
        // version of the same name exists, and activating this one would destroy it.
        const [newer] = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(
            and(
              eq(documents.userId, userId),
              eq(documents.name, target.name),
              gt(documents.version, target.version),
              ne(documents.status, 'failed')
            )
          )
          .limit(1);
        if (newer) return undefined;
        const older = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.userId, userId), eq(documents.name, target.name), ne(documents.id, id)));
        const olderIds = older.map((d) => d.id);
        if (olderIds.length > 0) {
          await tx.delete(chunks).where(and(eq(chunks.userId, userId), inArray(chunks.documentId, olderIds)));
          await tx
            .update(documents)
            .set({ isCurrent: false, file: null })
            .where(and(eq(documents.userId, userId), inArray(documents.id, olderIds)));
        }
        await tx
          .update(chunks)
          .set({ isCurrent: true })
          .where(and(eq(chunks.userId, userId), eq(chunks.documentId, id)));
        const [row] = await tx
          .update(documents)
          .set({ isCurrent: true, status: 'ready', error: null })
          .where(and(eq(documents.userId, userId), eq(documents.id, id)))
          .returning(metaColumns);
        return row;
      });
    },
    /**
     * Hard delete (plan 6a) of the document and every other version stored under the same name:
     * file, chunks, embeddings, summary and citations are removed; answers that cited it are
     * cleared (status 'removed', empty content); conversation titles that depended on it reset
     * to "Untitled"; its id is dropped from conversation scopes. One transaction.
     * Returns false when the user has no such document.
     */
    async delete(userId: string, id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [target] = await tx
          .select({ name: documents.name })
          .from(documents)
          .where(and(eq(documents.userId, userId), eq(documents.id, id)))
          .limit(1);
        if (!target) return false;
        const all = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.userId, userId), eq(documents.name, target.name)));
        const ids = all.map((d) => d.id);

        const cited = tx
          .select({ messageId: messageCitations.messageId })
          .from(messageCitations)
          .where(and(eq(messageCitations.userId, userId), inArray(messageCitations.documentId, ids)));
        const affected = await tx
          .update(messages)
          .set({ status: 'removed', content: '' })
          .where(and(eq(messages.userId, userId), inArray(messages.id, cited)))
          .returning({ conversationId: messages.conversationId });
        const convIds = [...new Set(affected.map((m) => m.conversationId))];
        if (convIds.length > 0) {
          await tx
            .update(conversations)
            .set({ title: 'Untitled' })
            .where(and(eq(conversations.userId, userId), inArray(conversations.id, convIds)));
        }
        // Refusal messages keep "closest passage" snippets of document text: drop this document's.
        const idList = sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `
        );
        await tx.execute(sql`
          update messages set refusal = jsonb_set(
            refusal, '{closest}',
            coalesce((select jsonb_agg(e) from jsonb_array_elements(refusal->'closest') e
                      where (e->>'documentId') not in (${idList})), '[]'::jsonb))
          where user_id = ${userId} and refusal is not null`);
        for (const docId of ids) {
          await tx
            .update(conversations)
            .set({ scopeDocumentIds: sql`array_remove(${conversations.scopeDocumentIds}, ${docId}::uuid)` })
            .where(
              and(
                eq(conversations.userId, userId),
                sql`${docId}::uuid = any(${conversations.scopeDocumentIds})`
              )
            );
        }
        await tx.delete(documents).where(and(eq(documents.userId, userId), inArray(documents.id, ids)));
        return true;
      });
    }
  };
}
