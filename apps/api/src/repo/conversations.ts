import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { conversations, documents } from '../db/schema';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ConversationRow = typeof conversations.$inferSelect;

export function conversationsRepo(db: Db) {
  return {
    /** Every scoped document must belong to the user, otherwise 404 (no existence leak). */
    async create(
      userId: string,
      input: { title?: string; scopeDocumentIds?: string[] } = {}
    ): Promise<ConversationRow> {
      const scope = [...new Set(input.scopeDocumentIds ?? [])];
      // A malformed id can never be a document: 404, not a raw database error.
      if (scope.some((id) => !UUID.test(id))) throw notFound('Document not found');
      if (scope.length > 0) {
        const owned = await db
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.userId, userId), inArray(documents.id, scope)));
        if (owned.length !== scope.length) throw notFound('Document not found');
      }
      const [row] = await db
        .insert(conversations)
        .values({ userId, title: input.title ?? 'Untitled', scopeDocumentIds: scope })
        .returning();
      return row!;
    },
    async get(userId: string, id: string): Promise<ConversationRow | undefined> {
      const [row] = await db
        .select()
        .from(conversations)
        .where(and(eq(conversations.userId, userId), eq(conversations.id, id)))
        .limit(1);
      return row;
    },
    async list(userId: string): Promise<ConversationRow[]> {
      return db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, userId))
        .orderBy(desc(conversations.createdAt));
    },
    /** Replace the scope ([] = all documents). Every id must be the user's own document, else 404. */
    async setScope(
      userId: string,
      id: string,
      scopeDocumentIds: string[]
    ): Promise<ConversationRow | undefined> {
      const scope = [...new Set(scopeDocumentIds)];
      if (scope.some((d) => !UUID.test(d))) throw notFound('Document not found');
      if (scope.length > 0) {
        const owned = await db
          .select({ id: documents.id })
          .from(documents)
          .where(and(eq(documents.userId, userId), inArray(documents.id, scope)));
        if (owned.length !== scope.length) throw notFound('Document not found');
      }
      const [row] = await db
        .update(conversations)
        .set({ scopeDocumentIds: scope })
        .where(and(eq(conversations.userId, userId), eq(conversations.id, id)))
        .returning();
      return row;
    },
    async rename(userId: string, id: string, title: string): Promise<ConversationRow | undefined> {
      const [row] = await db
        .update(conversations)
        .set({ title })
        .where(and(eq(conversations.userId, userId), eq(conversations.id, id)))
        .returning();
      return row;
    },
    async delete(userId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(conversations)
        .where(and(eq(conversations.userId, userId), eq(conversations.id, id)))
        .returning({ id: conversations.id });
      return rows.length > 0;
    }
  };
}
