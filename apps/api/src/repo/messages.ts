import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { conversations, documents, messageCitations, messages, type StoredRefusal } from '../db/schema';
import { assertCitationsOwned, type CitationRow, type NewCitation } from './citations';

export type MessageRow = typeof messages.$inferSelect;

export type NewMessage = {
  role: MessageRow['role'];
  content: string;
  status?: MessageRow['status'];
  model?: string | null;
  degraded?: boolean;
  caveat?: string | null;
  refusal?: StoredRefusal | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ExchangeInput = {
  question: string;
  assistant: Omit<NewMessage, 'role'>;
  citations: NewCitation[];
  /** Set the conversation title (first question). */
  title?: string;
  /** Replace the conversation scope ([] = all documents). */
  scopeDocumentIds?: string[];
};

export function messagesRepo(db: Db) {
  return {
    /** The conversation must belong to the user, otherwise 404. */
    async add(userId: string, conversationId: string, input: NewMessage): Promise<MessageRow> {
      const [conv] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.userId, userId), eq(conversations.id, conversationId)))
        .limit(1);
      if (!conv) throw notFound('Conversation not found');
      const [row] = await db
        .insert(messages)
        .values({ ...input, userId, conversationId })
        .returning();
      return row!;
    },
    /**
     * Persist one question/answer exchange atomically: user message, assistant message,
     * citations and the optional title/scope update. All-or-nothing; 404 on any foreign id.
     */
    async addExchange(
      userId: string,
      conversationId: string,
      input: ExchangeInput
    ): Promise<{ user: MessageRow; assistant: MessageRow; citations: CitationRow[] }> {
      return db.transaction(async (tx) => {
        const [conv] = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(and(eq(conversations.userId, userId), eq(conversations.id, conversationId)))
          .limit(1)
          .for('update');
        if (!conv) throw notFound('Conversation not found');
        if (input.citations.length > 0) await assertCitationsOwned(tx, userId, input.citations);
        const patch: { title?: string; scopeDocumentIds?: string[] } = {};
        if (input.title) patch.title = input.title;
        if (input.scopeDocumentIds) {
          const scope = [...new Set(input.scopeDocumentIds)];
          if (scope.some((id) => !UUID.test(id))) throw notFound('Document not found');
          if (scope.length > 0) {
            const owned = await tx
              .select({ id: documents.id })
              .from(documents)
              .where(and(eq(documents.userId, userId), inArray(documents.id, scope)));
            if (owned.length !== scope.length) throw notFound('Document not found');
          }
          patch.scopeDocumentIds = scope;
        }
        if (Object.keys(patch).length > 0) {
          await tx
            .update(conversations)
            .set(patch)
            .where(and(eq(conversations.userId, userId), eq(conversations.id, conversationId)));
        }
        // Explicit, increasing timestamps: both rows would otherwise share the transaction's now().
        const t0 = Date.now();
        const [user] = await tx
          .insert(messages)
          .values({
            userId,
            conversationId,
            role: 'user',
            content: input.question,
            createdAt: new Date(t0)
          })
          .returning();
        const [assistant] = await tx
          .insert(messages)
          .values({
            ...input.assistant,
            userId,
            conversationId,
            role: 'assistant',
            createdAt: new Date(t0 + 1)
          })
          .returning();
        const cites =
          input.citations.length > 0
            ? await tx
                .insert(messageCitations)
                .values(input.citations.map((c) => ({ ...c, userId, messageId: assistant!.id })))
                .returning()
            : [];
        return { user: user!, assistant: assistant!, citations: cites };
      });
    },
    async get(userId: string, id: string): Promise<MessageRow | undefined> {
      const [row] = await db
        .select()
        .from(messages)
        .where(and(eq(messages.userId, userId), eq(messages.id, id)))
        .limit(1);
      return row;
    },
    async listByConversation(userId: string, conversationId: string): Promise<MessageRow[]> {
      return db
        .select()
        .from(messages)
        .where(and(eq(messages.userId, userId), eq(messages.conversationId, conversationId)))
        .orderBy(asc(messages.createdAt), asc(messages.id));
    }
  };
}
