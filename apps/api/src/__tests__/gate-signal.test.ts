import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_GATE_CONFIG, relevanceGate } from '../rag/gate';
import { keywordSignal, retrieve, significantTerms } from '../rag/retrieve';
import { parseEnv } from '../config/env';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
beforeAll(async () => {
  t = await createHarness();
  const d = await t.repos.documents.create(t.a.id, {
    name: 'cloud-agreement.pdf',
    sha256: 'gate',
    mime: 'application/pdf',
    size: 1,
    file: Buffer.from('x')
  });
  const text = [
    'The Provider shall deliver the Cloud Service to the Customer in accordance with the Order Form.',
    'Either party may terminate this Agreement by giving sixty (60) days prior written notice to the other party.',
    'The Customer shall pay the Fees within thirty (30) days of the date of the invoice.',
    'The capital contribution of the Provider is described in the exhibit of the schedule.'
  ];
  await t.repos.chunks.insertMany(
    t.a.id,
    d.id,
    text.map((content, i) => ({
      position: i,
      page: i + 1,
      kind: 'text' as const,
      content,
      embedding: axisVector(i)
    }))
  );
  await t.repos.documents.activateVersion(t.a.id, d.id);
});
afterAll(async () => {
  await t.close();
});

describe('keyword signal', () => {
  it('drops stop words in several languages and one-character tokens', () => {
    expect(significantTerms('What is the capital of Australia?')).toEqual(['capital', 'australia']);
    expect(significantTerms('Wie ist die Kündigungsfrist von dem Vertrag?')).toEqual([
      'kündigungsfrist',
      'vertrag'
    ]);
    expect(significantTerms('the of a ?! 7')).toEqual([]);
  });

  it('needs two distinct significant terms in the chunk (one when the query has one)', () => {
    const chunk = 'The capital contribution of the Provider is described in the exhibit.';
    expect(keywordSignal(chunk, significantTerms('capital of Australia'))).toBe(false); // only "capital"
    expect(keywordSignal(chunk, significantTerms('capital contribution'))).toBe(true);
    expect(keywordSignal(chunk, significantTerms('provider'))).toBe(true);
    expect(keywordSignal(chunk, significantTerms('the of'))).toBe(false);
  });
});

describe('retrieval signal and gate on a realistic corpus', () => {
  const embedFor = (axis: number) => async () => axisVector(axis);

  it('off-topic question: no keyword hit on any chunk, and the gate refuses without an LLM call', async () => {
    // orthogonal vector -> cosine 0 for every chunk; stop words ("the", "of") appear everywhere
    const hits = await retrieve(t.repos, embedFor(300), t.a.id, 'What is the capital of Australia?');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.keywordHit)).toBe(false);
    const decision = relevanceGate(hits);
    expect(decision.pass).toBe(false);
  });

  it('on-topic question: keyword evidence and the gate passes', async () => {
    const hits = await retrieve(
      t.repos,
      embedFor(1),
      t.a.id,
      'How many days notice to terminate the agreement?'
    );
    const top = hits.find((h) => h.text.includes('terminate'))!;
    expect(top.keywordHit).toBe(true);
    expect(relevanceGate(hits).pass).toBe(true);
  });

  it('a lexical match without vector similarity still passes (exact-term lookups)', async () => {
    const hits = await retrieve(t.repos, embedFor(300), t.a.id, 'invoice fees thirty days');
    expect(hits.find((h) => h.text.includes('invoice'))?.keywordHit).toBe(true);
    expect(relevanceGate(hits).pass).toBe(true);
  });

  it('the default threshold is 0.84 and GATE_MIN_COSINE is configurable', () => {
    expect(DEFAULT_GATE_CONFIG.minCosine).toBe(0.84);
    const valid = {
      DATABASE_URL: 'postgres://localhost/x',
      WEB_ORIGIN: 'http://localhost:3000',
      SESSION_SECRET: 'x'.repeat(32)
    };
    expect(parseEnv(valid).GATE_MIN_COSINE).toBeUndefined();
    expect(parseEnv({ ...valid, GATE_MIN_COSINE: '0.9' }).GATE_MIN_COSINE).toBe(0.9);
    expect(() => parseEnv({ ...valid, GATE_MIN_COSINE: '1.5' })).toThrow(/GATE_MIN_COSINE/);
  });
});
