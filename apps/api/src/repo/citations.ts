import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { chunks, documents, messageCitations, messages } from '../db/schema';

export type CitationRow = typeof messageCitations.$inferSelect;

export type NewCitation = {
  documentId: string;
  chunkId?: string | null;
  docName: string;
  docVersion: number;
  page?: number | null;
  quote: string;
  /** Marker number [n] in the answer text. */
  n?: number;
  section?: string | null;
  passage?: string | null;
};

/** Anything with select/insert: the Drizzle db or a transaction. */
export type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

/** Every cited document must be the user's, and every cited chunk the user's AND in that document. */
export async function assertCitationsOwned(db: Executor, userId: string, rows: NewCitation[]): Promise<void> {
  const docIds = [...new Set(rows.map((r) => r.documentId))];
  const owned = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.userId, userId), inArray(documents.id, docIds)));
  if (owned.length !== docIds.length) throw notFound('Document not found');
  const chunkIds = [...new Set(rows.flatMap((r) => (r.chunkId ? [r.chunkId] : [])))];
  if (chunkIds.length > 0) {
    const found = await db
      .select({ id: chunks.id, documentId: chunks.documentId })
      .from(chunks)
      .where(and(eq(chunks.userId, userId), inArray(chunks.id, chunkIds)));
    const docOf = new Map(found.map((c) => [c.id, c.documentId]));
    for (const r of rows) {
      if (r.chunkId && docOf.get(r.chunkId) !== r.documentId) throw notFound('Passage not found');
    }
  }
}

export function citationsRepo(db: Db) {
  return {
    /** The message and every cited document/chunk must belong to the user, otherwise 404. */
    async addMany(userId: string, messageId: string, rows: NewCitation[]): Promise<CitationRow[]> {
      if (rows.length === 0) return [];
      const [msg] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.userId, userId), eq(messages.id, messageId)))
        .limit(1);
      if (!msg) throw notFound('Message not found');
      await assertCitationsOwned(db, userId, rows);
      return db
        .insert(messageCitations)
        .values(rows.map((r) => ({ ...r, userId, messageId })))
        .returning();
    },
    async listByMessage(userId: string, messageId: string): Promise<CitationRow[]> {
      return db
        .select()
        .from(messageCitations)
        .where(and(eq(messageCitations.userId, userId), eq(messageCitations.messageId, messageId)));
    },
    async listByMessages(userId: string, messageIds: string[]): Promise<CitationRow[]> {
      if (messageIds.length === 0) return [];
      return db
        .select()
        .from(messageCitations)
        .where(and(eq(messageCitations.userId, userId), inArray(messageCitations.messageId, messageIds)));
    }
  };
}
