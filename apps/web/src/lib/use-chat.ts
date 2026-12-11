'use client';
import type { Conversation, Message } from '@lumen/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import { chatApi } from './chat-api';

export type ChatError = {
  message: string;
  retryAfterSeconds?: number;
  content: string;
  /** not_configured = 503 llm_not_configured (the server has no language-model key). */
  kind?: 'not_configured' | 'documents_changed';
};

/**
 * Conversation state for the chat UI. Answers arrive complete (no streaming): while a question is in flight
 * `pending` holds the question text and the UI shows the thinking state.
 */
export function useChat({
  initialConversationId,
  onActiveChange
}: {
  initialConversationId: string | null;
  onActiveChange: (id: string | null) => void;
}) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialConversationId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<ChatError | null>(null);
  const [scope, setScope] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const token = useRef(0); // guards against late responses after switching conversations
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const open = useCallback(
    async (id: string | null, list?: Conversation[]) => {
      const mine = ++token.current;
      setActiveId(id);
      onActiveChange(id);
      setPending(null);
      setError(null);
      if (!id) {
        setMessages([]);
        return;
      }
      setLoading(true);
      try {
        const msgs = await chatApi.listMessages(id);
        if (mine !== token.current) return;
        setMessages(msgs);
        const conv = (list ?? conversations).find((c) => c.id === id);
        if (conv) setScope(conv.scopeDocumentIds);
      } catch {
        if (mine !== token.current) return;
        setMessages([]);
        setActiveId(null);
        onActiveChange(null);
      } finally {
        if (mine === token.current) setLoading(false);
      }
    },
    [conversations, onActiveChange]
  );

  // initial load: list conversations, then open the one named in the URL (if it still exists)
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await chatApi.listConversations();
        if (cancelled) return;
        setConversations(list);
        if (initialConversationId && list.some((c) => c.id === initialConversationId)) {
          await open(initialConversationId, list);
        } else if (initialConversationId) {
          setActiveId(null);
          onActiveChange(null);
        }
      } catch {
        /* the sidebar simply shows no conversations */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const send = useCallback(
    async (content: string, scopeOverride?: string[] | null) => {
      const text = content.trim();
      if (!text || pending !== null) return;
      const useScope = scopeOverride === undefined ? scope : scopeOverride;
      if (scopeOverride !== undefined) setScope(scopeOverride);
      setError(null);
      setPending(text);
      const mine = token.current;
      let createdId: string | null = null;
      try {
        let id = activeRef.current;
        if (!id) {
          const conv = await chatApi.createConversation(useScope);
          id = conv.id;
          createdId = conv.id;
          if (mine !== token.current) return;
          setActiveId(id);
          onActiveChange(id);
        }
        const res = await chatApi.sendMessage(id, text, useScope);
        if (mine !== token.current) return;
        setMessages((m) => [...m, res.userMessage, res.assistantMessage]);
        setConversations((list) => [res.conversation, ...list.filter((c) => c.id !== res.conversation.id)]);
        setPending(null);
      } catch (e) {
        if (createdId) {
          // The conversation we just created never got a message: drop it so failures don't leave empty chats.
          void chatApi.deleteConversation(createdId).catch(() => undefined);
          if (mine === token.current) {
            setActiveId(null);
            onActiveChange(null);
          }
        }
        if (mine !== token.current) return;
        const api = e instanceof ApiError ? e : null;
        setPending(null);
        setError({
          content: text,
          kind:
            api?.code === 'llm_not_configured'
              ? 'not_configured'
              : api?.code === 'documents_changed'
                ? 'documents_changed'
                : undefined,
          message:
            api?.code === 'rate_limited'
              ? api.message || 'The language model is busy right now.'
              : (api?.message ?? 'Something went wrong. Please try again.'),
          retryAfterSeconds: api?.code === 'rate_limited' ? (api.retryAfterSeconds ?? 30) : undefined
        });
      }
    },
    [pending, scope, onActiveChange]
  );

  const retry = useCallback(() => {
    if (error) void send(error.content);
  }, [error, send]);

  const remove = useCallback(
    async (id: string) => {
      await chatApi.deleteConversation(id);
      setConversations((list) => list.filter((c) => c.id !== id));
      if (activeRef.current === id) await open(null);
    },
    [open]
  );

  const newChat = useCallback(() => {
    void open(null);
  }, [open]);

  /**
   * A document was deleted or replaced: the server cleared the dependent answers (and titles), so
   * reload the list and the open thread instead of keeping deleted passages on screen.
   */
  const resync = useCallback(async () => {
    if (pending !== null) return;
    try {
      const list = await chatApi.listConversations();
      setConversations(list);
      const id = activeRef.current;
      if (id && list.some((c) => c.id === id)) {
        const msgs = await chatApi.listMessages(id);
        if (activeRef.current === id) setMessages(msgs);
      }
    } catch {
      /* keep what is shown; the next navigation reloads */
    }
  }, [pending]);

  return {
    resync,
    conversations,
    activeId,
    messages,
    pending,
    error,
    scope,
    setScope,
    loading,
    send,
    retry,
    remove,
    open,
    newChat
  };
}
