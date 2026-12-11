import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GATE_CONFIG, isTooShortQuestion, relevanceGate } from './gate.js';
import type { RetrievedChunk } from './types.js';

const mk = (id: string, cosine?: number, keywordHit?: boolean): RetrievedChunk => ({
  id,
  userId: 'u1',
  documentId: 'd',
  documentName: 'Doc.pdf',
  version: 1,
  page: 1,
  kind: 'text',
  text: `passage ${id}   with   spaces`,
  cosine,
  keywordHit
});

describe('relevanceGate', () => {
  it('passes when best cosine reaches the threshold', () => {
    expect(relevanceGate([mk('a', 0.9), mk('b', 0.5)])).toMatchObject({ pass: true, bestCosine: 0.9 });
  });

  it('passes on a keyword hit even with low cosine', () => {
    expect(relevanceGate([mk('a', 0.5, true)]).pass).toBe(true);
  });

  it('refuses when cosine is low and there is no keyword hit, returning closest passages with scores', () => {
    const d = relevanceGate([mk('a', 0.6), mk('b', 0.72), mk('c', 0.4)]);
    expect(d.pass).toBe(false);
    if (d.pass) return;
    expect(d.reason).toBe('low_relevance');
    expect(d.closest.map((c) => [c.chunkId, c.cosine])).toEqual([
      ['b', 0.72],
      ['a', 0.6],
      ['c', 0.4]
    ]);
    expect(d.closest[0]?.snippet).toBe('passage b with spaces');
  });

  it('refuses with no_results on an empty set', () => {
    expect(relevanceGate([])).toMatchObject({ pass: false, reason: 'no_results', closest: [] });
  });

  it('thresholds are configurable', () => {
    const set = [mk('a', 0.7)];
    expect(relevanceGate(set).pass).toBe(false);
    expect(relevanceGate(set, { minCosine: 0.65 }).pass).toBe(true);
    expect(relevanceGate([mk('a', 0.7), mk('b', 0.3, true)], { minCosine: 0.9 }).pass).toBe(true);
  });

  it('optional keyword floor: keyword hit alone is not enough below it', () => {
    expect(relevanceGate([mk('a', 0.5, true)], { minCosineWithKeyword: 0.6 }).pass).toBe(false);
    expect(relevanceGate([mk('a', 0.65, true)], { minCosineWithKeyword: 0.6 }).pass).toBe(true);
  });

  it('limits the closest list', () => {
    const d = relevanceGate(
      Array.from({ length: 9 }, (_, i) => mk(`c${i}`, (0.1 * i) / 10)),
      { closestCount: 3 }
    );
    expect(d.pass === false && d.closest).toHaveLength(3);
  });

  it('defaults are documented values', () => {
    expect(DEFAULT_GATE_CONFIG.minCosine).toBe(0.84);
  });

  it('on refusal the LLM is never called (pipeline composition)', async () => {
    const llm = vi.fn(async () => 'answer');
    const answer = async (set: RetrievedChunk[]) => (relevanceGate(set).pass ? llm() : 'refused');
    expect(await answer([mk('a', 0.3)])).toBe('refused'); // "Who won the 2022 World Cup?"
    expect(llm).toHaveBeenCalledTimes(0);
    expect(await answer([mk('a', 0.9)])).toBe('answer');
    expect(llm).toHaveBeenCalledTimes(1);
  });

  it('too-short and chit-chat questions are detected; real short questions are not', () => {
    for (const q of ['hi', '?', 'ok thanks', 'Thanks!', 'hello', 'a', '  ', 'yes please'])
      expect(isTooShortQuestion(q), q).toBe(true);
    for (const q of [
      'refunds',
      'What is the notice period?',
      'Kündigungsfrist?',
      '会社の期間は？',
      'FAQ',
      'hi, what is the refund policy?'
    ])
      expect(isTooShortQuestion(q), q).toBe(false);
  });
});
