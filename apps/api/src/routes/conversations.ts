import { Router } from 'express';
import { z } from 'zod';
import {
  createConversationSchema,
  sendMessageSchema,
  type Citation,
  type Conversation,
  type Message,
  type SendMessageResponse
} from '@lumen/shared';
import type { ResolvedDeps } from '../app';
import { HttpError, notFound, parseOrThrow } from '../http';
import { currentUser, requireAuth } from '../middleware/auth';
import { runPipeline } from '../rag/pipeline';
import { SourcesChanged, type CitationRow, type ConversationRow, type MessageRow } from '../repo';

const idParam = z.string().uuid();
const NEW_CHAT = 'New chat';

export function toConversationDto(c: ConversationRow): Conversation {
  return {
    id: c.id,
    title: c.title === 'Untitled' ? NEW_CHAT : c.title,
    scopeDocumentIds: c.scopeDocumentIds.length > 0 ? c.scopeDocumentIds : null,
    createdAt: c.createdAt.toISOString()
  };
}

function toCitationDto(c: CitationRow): Citation {
  return {
    n: c.n,
    chunkId: c.chunkId,
    documentId: c.documentId,
    documentName: c.docName,
    version: c.docVersion,
    page: c.page ?? 1,
    ...(c.section ? { section: c.section } : {}),
    quote: c.quote,
    ...(c.passage ? { passage: c.passage } : {})
  };
}

export function toMessageDto(m: MessageRow, citations: CitationRow[]): Message {
  const removed = m.status === 'removed';
  return {
    id: m.id,
    role: m.role,
    status: m.status,
    content: removed ? '' : m.content,
    ...(m.degraded ? { degraded: true } : {}),
    ...(m.caveat && !removed ? { caveat: m.caveat } : {}),
    citations: removed ? [] : citations.sort((a, b) => a.n - b.n).map(toCitationDto),
    ...(m.refusal && !removed
      ? {
          refusal: {
            reason: m.refusal.reason,
            ...(m.refusal.threshold !== undefined ? { threshold: m.refusal.threshold } : {}),
            closest: m.refusal.closest.map((c) => ({
              documentName: c.documentName,
              version: c.version,
              page: c.page,
              ...(c.section ? { section: c.section } : {}),
              snippet: c.snippet,
              score: c.score
            }))
          }
        }
      : {}),
    createdAt: m.createdAt.toISOString()
  };
}

/** First question, collapsed and cut at a word boundary, becomes the title (no LLM call needed). */
export function titleFrom(question: string): string {
  const flat = question.replace(/\s+/g, ' ').trim();
  if (flat.length <= 60) return flat;
  const cut = flat.slice(0, 60);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > 30 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

export function conversationsRouter(deps: ResolvedDeps): Router {
  const { repos, guards } = deps;
  const router = Router();
  router.use('/conversations', requireAuth(repos));

  const idOf = (raw: string | undefined): string => {
    const p = idParam.safeParse(raw);
    if (!p.success) throw notFound('Conversation not found');
    return p.data;
  };

  router.post('/conversations', async (req, res) => {
    const user = currentUser(req);
    const body = parseOrThrow(createConversationSchema, req.body ?? {});
    const conv = await repos.conversations.create(user.id, { scopeDocumentIds: body.scopeDocumentIds ?? [] });
    res.status(201).json(toConversationDto(conv));
  });

  router.get('/conversations', async (req, res) => {
    const list = await repos.conversations.list(currentUser(req).id);
    res.json({ conversations: list.map(toConversationDto) });
  });

  router.delete('/conversations/:id', async (req, res) => {
    const removed = await repos.conversations.delete(currentUser(req).id, idOf(req.params.id));
    if (!removed) throw notFound('Conversation not found');
    res.status(204).end();
  });

  router.get('/conversations/:id/messages', async (req, res) => {
    const user = currentUser(req);
    const id = idOf(req.params.id);
    if (!(await repos.conversations.get(user.id, id))) throw notFound('Conversation not found');
    const messages = await repos.messages.listByConversation(user.id, id);
    const cites = await repos.citations.listByMessages(
      user.id,
      messages.map((m) => m.id)
    );
    res.json({
      messages: messages.map((m) =>
        toMessageDto(
          m,
          cites.filter((c) => c.messageId === m.id)
        )
      )
    });
  });

  router.post('/conversations/:id/messages', guards.chatLimiter, async (req, res) => {
    const user = currentUser(req);
    const id = idOf(req.params.id);
    const body = parseOrThrow(sendMessageSchema, req.body);
    const conv = await repos.conversations.get(user.id, id);
    if (!conv) throw notFound('Conversation not found');
    if (!deps.llm || !deps.embedQuery) {
      throw new HttpError(503, 'llm_not_configured', 'The AI service is not configured on this server.');
    }

    // A message may override (and persist) the scope; null/[] = all documents.
    let scope = conv.scopeDocumentIds;
    if (body.scopeDocumentIds !== undefined) {
      scope = body.scopeDocumentIds ?? [];
      // Validate ownership before spending any LLM budget.
      await repos.conversations.setScope(user.id, id, scope);
    }

    const prior = await repos.messages.listByConversation(user.id, id);
    const history = prior.map((m) => ({ role: m.role, content: m.content, status: m.status }));
    const pipelineDeps = {
      repos,
      llm: deps.llm,
      embedQuery: deps.embedQuery,
      budget: guards.budget,
      ...(deps.gate ? { gate: deps.gate } : {})
    };

    /** Retrieve, answer, verify and save. Saves nothing unless every cited source still exists. */
    const attempt = async () => {
      const outcome = await runPipeline(pipelineDeps, user.id, body.content, history, scope);
      return repos.messages.addExchange(user.id, id, {
        question: body.content,
        ...(prior.length === 0 ? { title: titleFrom(body.content) } : {}),
        assistant:
          outcome.kind === 'answer'
            ? {
                content: outcome.content,
                status: 'ok',
                model: outcome.model,
                degraded: outcome.degraded,
                caveat: outcome.caveat ?? null
              }
            : {
                content: outcome.content,
                status: 'refused',
                model: outcome.model,
                degraded: outcome.degraded,
                refusal: outcome.refusal
              },
        citations: outcome.kind === 'answer' ? outcome.citations : []
      });
    };

    // A document may be replaced or deleted while the answer is being produced. Retry once against
    // the current version; if the sources move again, say so instead of saving something stale.
    let saved;
    try {
      saved = await attempt();
    } catch (err) {
      if (!(err instanceof SourcesChanged)) throw err;
      try {
        saved = await attempt();
      } catch (err2) {
        if (!(err2 instanceof SourcesChanged)) throw err2;
        throw new HttpError(
          409,
          'documents_changed',
          'Your documents changed while answering; please ask again.'
        );
      }
    }
    const fresh = await repos.conversations.get(user.id, id);
    const response: SendMessageResponse = {
      conversation: toConversationDto(fresh ?? conv),
      userMessage: toMessageDto(saved.user, []),
      assistantMessage: toMessageDto(saved.assistant, saved.citations)
    };
    res.json(response);
  });

  return router;
}
