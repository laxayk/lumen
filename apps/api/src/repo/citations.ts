import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { documents, messageCitations, messages } from '../db/schema';

export type CitationRow = typeof messageCitations.$inferSelect;

export type NewCitation = {
  documentId: string;
  chunkId?: string | null;
  docName: string;
  docVersion: number;
  page?: number | null;
  quote: string;
};

export function citationsRepo(db: Db) {
  return {
    /** The message and every cited document must belong to the user, otherwise 404. */
    async addMany(userId: string, messageId: string, rows: NewCitation[]): Promise<CitationRow[]> {
      if (rows.length === 0) return [];
      const [msg] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.userId, userId), eq(messages.id, messageId)))
        .limit(1);
      if (!msg) throw notFound('Message not found');
      const docIds = [...new Set(rows.map((r) => r.documentId))];
      const owned = await db
        .select({ id: documents.id })
        .from(documents)
        .where(and(eq(documents.userId, userId), inArray(documents.id, docIds)));
      if (owned.length !== docIds.length) throw notFound('Document not found');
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
