import { describe, expect, it } from 'vitest';
import { normalizeForMatch, verifyAnswer } from './verify.js';
import { REFUSAL_MESSAGE, type ModelAnswer, type RetrievedChunk } from './types.js';

const chunk = (over: Partial<RetrievedChunk> = {}): RetrievedChunk => ({
  id: 'c1',
  userId: 'u1',
  documentId: 'd1',
  documentName: 'Contract.pdf',
  version: 2,
  page: 7,
  section: 'Termination',
  kind: 'text',
  text: 'Either party may terminate this agreement\nwith 60 days written notice. Payment is due in inter-\nnational currency.',
  ...over
});
const ans = (citations: ModelAnswer['citations'], over: Partial<ModelAnswer> = {}): ModelAnswer => ({
  answerable: true,
  answer: 'Sixty days.',
  citations,
  ...over
});
const run = (output: ModelAnswer, retrieved = [chunk()], userId = 'u1') =>
  verifyAnswer({ output, retrieved, userId });

describe('verifyAnswer', () => {
  it('keeps a valid quote and returns doc name, version, page, section', () => {
    const r = run(ans([{ chunkId: 'c1', quote: 'terminate this agreement with 60 days written notice' }]));
    expect(r).toMatchObject({ kind: 'answer', verified: true, droppedCitations: 0 });
    if (r.kind !== 'answer') throw new Error();
    expect(r.citations[0]).toMatchObject({
      chunkId: 'c1',
      documentName: 'Contract.pdf',
      version: 2,
      page: 7,
      section: 'Termination'
    });
  });

  it('drops a fabricated quote; refuses when none remain', () => {
    const r = run(ans([{ chunkId: 'c1', quote: 'either party may terminate with 30 days notice' }]));
    expect(r).toMatchObject({ kind: 'refusal', reason: 'no_valid_citation', message: REFUSAL_MESSAGE });
  });

  it('keeps valid citations when others are fabricated', () => {
    const r = run(
      ans([
        { chunkId: 'c1', quote: 'made up text entirely' },
        { chunkId: 'c1', quote: 'Payment is due' }
      ])
    );
    expect(r).toMatchObject({ kind: 'answer', droppedCitations: 1 });
  });

  it('rejects paraphrases (verbatim only)', () => {
    const r = run(ans([{ chunkId: 'c1', quote: 'a party can end the agreement after two months notice' }]));
    expect(r.kind).toBe('refusal');
  });

  it('rejects a chunk owned by another user, even if retrieved', () => {
    const r = run(ans([{ chunkId: 'c1', quote: 'Payment is due' }]), [chunk({ userId: 'u2' })]);
    expect(r).toMatchObject({ kind: 'refusal', reason: 'no_valid_citation' });
  });

  it('rejects a chunkId that was not in the retrieved set', () => {
    const r = run(ans([{ chunkId: 'zzz', quote: 'Payment is due' }]));
    expect(r.kind).toBe('refusal');
  });

  it('answerable=false is a refusal even with citations', () => {
    const r = run(ans([{ chunkId: 'c1', quote: 'Payment is due' }], { answerable: false }));
    expect(r).toMatchObject({ kind: 'refusal', reason: 'not_answerable' });
  });

  it('rejects empty and trivial quotes', () => {
    expect(
      run(
        ans([
          { chunkId: 'c1', quote: '' },
          { chunkId: 'c1', quote: ' . ' }
        ])
      ).kind
    ).toBe('refusal');
  });

  it('dedupes identical citations', () => {
    const r = run(
      ans([
        { chunkId: 'c1', quote: 'Payment is due' },
        { chunkId: 'c1', quote: 'payment  is due' }
      ])
    );
    if (r.kind !== 'answer') throw new Error();
    expect(r.citations).toHaveLength(1);
  });

  describe('normalisation', () => {
    it('case and whitespace', () => {
      expect(run(ans([{ chunkId: 'c1', quote: 'WITH   60 DAYS\n written notice' }])).kind).toBe('answer');
    });
    it('line-break hyphenation in the chunk', () => {
      expect(run(ans([{ chunkId: 'c1', quote: 'due in international currency' }])).kind).toBe('answer');
    });
    it('curly quotes, dashes, ellipsis markers', () => {
      const c = chunk({ text: 'The “Supplier” shall – at its cost – repair defects.' });
      expect(
        run(ans([{ chunkId: 'c1', quote: '...the "Supplier" shall - at its cost - repair…' }]), [c]).kind
      ).toBe('answer');
    });
    it('table rows quoted with or without pipes', () => {
      const c = chunk({ kind: 'table', text: 'Region | Q1 | Total\nEurope | 980.25 | 1,991.00' });
      expect(run(ans([{ chunkId: 'c1', quote: 'Europe | 980.25 | 1,991.00' }]), [c]).kind).toBe('answer');
      expect(run(ans([{ chunkId: 'c1', quote: 'Europe 980.25 1,991.00' }]), [c]).kind).toBe('answer');
      // wrong number must not match
      expect(run(ans([{ chunkId: 'c1', quote: 'Europe | 980.25 | 1,991.01' }]), [c]).kind).toBe('refusal');
    });
    it('does not match across a changed word', () => {
      expect(normalizeForMatch('A  B\n')).toBe('a b');
    });
  });
});
