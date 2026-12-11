import {
  chunkContextSchema,
  conversationListSchema,
  conversationSchema,
  documentSummaryResponseSchema,
  messageListSchema,
  sendMessageResponseSchema,
  type ContextChunk,
  type Conversation,
  type DocumentSummary,
  type Message,
  type SendMessageResponse
} from '@lumen/shared';
import { api } from './api';

// Responses are parsed with the shared zod schemas so a contract drift fails loudly at the boundary.
export const chatApi = {
  listConversations: async (): Promise<Conversation[]> =>
    conversationListSchema.parse(await api<unknown>('/conversations')).conversations,
  createConversation: async (scopeDocumentIds: string[] | null): Promise<Conversation> =>
    conversationSchema.parse(
      await api<unknown>('/conversations', { method: 'POST', json: { scopeDocumentIds } })
    ),
  deleteConversation: (id: string) =>
    api<void>(`/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listMessages: async (id: string): Promise<Message[]> =>
    messageListSchema.parse(await api<unknown>(`/conversations/${encodeURIComponent(id)}/messages`)).messages,
  sendMessage: async (
    id: string,
    content: string,
    scopeDocumentIds: string[] | null
  ): Promise<SendMessageResponse> =>
    sendMessageResponseSchema.parse(
      await api<unknown>(`/conversations/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        json: { content, scopeDocumentIds }
      })
    ),
  // Real shape: GET /documents/:id/chunks/:chunkId/context (packages/shared/src/documents.ts).
  chunkContext: async (documentId: string, chunkId: string): Promise<ContextChunk[]> =>
    chunkContextSchema
      .parse(
        await api<unknown>(
          `/documents/${encodeURIComponent(documentId)}/chunks/${encodeURIComponent(chunkId)}/context`
        )
      )
      .chunks.map((c) => ({
        id: c.id,
        page: c.page ?? 1,
        section: c.section ?? undefined,
        kind: c.kind,
        text: c.text,
        isCited: c.cited
      })),
  summary: async (documentId: string): Promise<DocumentSummary> =>
    documentSummaryResponseSchema.parse(
      await api<unknown>(`/documents/${encodeURIComponent(documentId)}/summary`)
    ).summary,
  retrySummary: async (documentId: string): Promise<DocumentSummary> =>
    documentSummaryResponseSchema.parse(
      await api<unknown>(`/documents/${encodeURIComponent(documentId)}/summary/retry`, { method: 'POST' })
    ).summary
};
