/**
 * QA wave 3 unit-level cases. `it.fails` marks defects found in review (expected to fail today;
 * convert to a normal `it` once fixed, vitest then flags the stale marker).
 */
import { describe, expect, it } from 'vitest';
import { chunkDocument } from '../ingest/chunker';
import { estimateTokens } from '../ingest/tokens';
import { relevanceGate } from '../rag/gate';
import type { RetrievedChunk } from '../rag/types';
import { verifyAnswer } from '../rag/verify';
import { toOrTsQuery } from '../repo';

const chunk = (text: string): RetrievedChunk => ({
  id: 'c1',
  userId: 'u1',
  documentId: 'd1',
  documentName: 'a.pdf',
  version: 1,
  page: 1,
  kind: 'text',
  text
});

describe('QA wave 3: verification strength', () => {
  const policy = chunk('Refunds are accepted within thirty days of purchase. The fee schedule is below.');

  it('accepts a normal verbatim quote', () => {
    const r = verifyAnswer({
      output: {
        answerable: true,
        answer: 'Thirty days.',
        citations: [{ chunkId: 'c1', quote: 'accepted within thirty days of purchase' }]
      },
      retrieved: [policy],
      userId: 'u1'
    });
    expect(r.kind).toBe('answer');
  });

  // DEFECT: any 2+ letter substring is "verified" (e.g. "the"), so an answer with a throwaway
  // quote shows a "Quotes verified" badge although the quote supports nothing.
  it.fails('rejects a trivially short quote that cannot support an answer', () => {
    const r = verifyAnswer({
      output: {
        answerable: true,
        answer: 'Refunds take 90 days.',
        citations: [{ chunkId: 'c1', quote: 'the' }]
      },
      retrieved: [policy],
      userId: 'u1'
    });
    expect(r.kind).toBe('refusal');
  });

  // DEFECT: the answer text is never compared with the quote: a number that is in no cited
  // passage passes verification.
  it.fails('rejects an answer whose figures appear in none of the cited quotes', () => {
    const r = verifyAnswer({
      output: {
        answerable: true,
        answer: 'The refund window is 90 days and the fee is $5,000.',
        citations: [{ chunkId: 'c1', quote: 'The fee schedule is below.' }]
      },
      retrieved: [policy],
      userId: 'u1'
    });
    expect(r.kind).toBe('refusal');
  });
});

describe('QA wave 3: keyword search feeding the gate', () => {
  // DEFECT: stopwords are part of the OR query, so almost every English question has a "keyword
  // hit" and the gate's keyword branch passes unrelated questions ("capital of France").
  it.fails('does not build the keyword query from stopwords', () => {
    const q = toOrTsQuery('What is the capital of France?') ?? '';
    for (const w of ['what', 'is', 'the', 'of']) expect(q.split(' | ')).not.toContain(w);
  });

  it('gate passes an irrelevant question when only a keyword (stopword) hit exists (documents current behaviour)', () => {
    const d = relevanceGate([{ ...chunk('FAQ'), cosine: 0.72, keywordHit: true }]);
    expect(d.pass).toBe(true);
  });
});

describe('QA wave 3: chunker cost on unbroken text', () => {
  const work = (text: string) => {
    let chars = 0;
    chunkDocument(
      { pages: [{ page: 1, blocks: [{ kind: 'text', text }] }] },
      { countTokens: (s) => ((chars += s.length), estimateTokens(s)) }
    );
    return chars / text.length;
  };

  it('prose with sentences costs about 5 counted characters per input character', () => {
    const prose = Array.from(
      { length: 1500 },
      (_, i) => `Sentence ${i} about the quarterly figure was ${i} units. `
    ).join('');
    expect(work(prose)).toBeLessThan(30);
  });

  // DEFECT: text without spaces (CJK, base64, minified) is counted again and again (about 250x and
  // 950x its size). With the real tokenizer a 400 KB CJK file blocked the event loop for 72 s.
  it.fails('CJK text is not re-counted quadratically', () => {
    expect(
      work('会社の年次報告書と財務結果はここにあります。契約期間は三十日です。'.repeat(1000))
    ).toBeLessThan(30);
  });
  it.fails('text with no whitespace is not re-counted quadratically', () => {
    expect(work('x'.repeat(30_000))).toBeLessThan(30);
  });
});
