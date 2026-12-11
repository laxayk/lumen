import { describe, expect, it } from 'vitest';
import { messageSchema, rateLimitedErrorSchema, sendMessageSchema } from './chat';

describe('chat schemas', () => {
  it('accepts a grounded and a refused message', () => {
    const base = { id: 'm1', role: 'assistant', content: 'x', createdAt: '2026-01-01T00:00:00Z' };
    const ok = {
      ...base,
      status: 'ok',
      citations: [
        { n: 1, chunkId: 'c', documentId: 'd', documentName: 'a.pdf', version: 1, page: 2, quote: 'q' }
      ]
    };
    const refused = {
      ...base,
      status: 'refused',
      citations: [],
      refusal: {
        reason: 'no_relevant_passages',
        closest: [{ documentName: 'a.pdf', version: 1, page: 1, snippet: 's', score: 0.3 }]
      }
    };
    expect(messageSchema.safeParse(ok).success).toBe(true);
    expect(messageSchema.safeParse(refused).success).toBe(true);
    expect(messageSchema.safeParse({ ...ok, status: 'weird' }).success).toBe(false);
  });
  it('trims and bounds the question', () => {
    expect(sendMessageSchema.parse({ content: '  hi ' }).content).toBe('hi');
    expect(sendMessageSchema.safeParse({ content: '   ' }).success).toBe(false);
    expect(sendMessageSchema.safeParse({ content: 'x'.repeat(2001) }).success).toBe(false);
  });
  it('rate limit error carries retryAfterSeconds', () => {
    expect(
      rateLimitedErrorSchema.safeParse({
        error: { code: 'rate_limited', message: 'm', retryAfterSeconds: 30 }
      }).success
    ).toBe(true);
  });
});
