import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { notFound } from '../http';
import { conversations, messages } from '../db/schema';

export type MessageRow = typeof messages.$inferSelect;

export type NewMessage = {
  role: MessageRow['role'];
  content: string;
  status?: MessageRow['status'];
  model?: string | null;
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
