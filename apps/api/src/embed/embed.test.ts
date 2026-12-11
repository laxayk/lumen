import { describe, expect, it, beforeAll } from 'vitest';
import { embedPassages, embedQuery, dot, EMBED_DIMS } from './index.js';

// Needs the model on disk or network access to the HF hub; skipped otherwise.
let available = false;
beforeAll(async () => {
  try {
    await embedQuery('warmup');
    available = true;
  } catch {
    available = false;
  }
}, 300_000);

const t = (name: string, fn: () => Promise<void>, timeout = 120_000) =>
  it(
    name,
    async (ctx) => {
      if (!available) return ctx.skip();
      await fn();
    },
    timeout
  );

describe('embedding service', () => {
  t('returns normalised 384-dim vectors', async () => {
    const [v] = await embedPassages(['Revenue grew 12% in 2023.']);
    expect(v).toHaveLength(EMBED_DIMS);
    expect(Math.sqrt(dot(v!, v!))).toBeCloseTo(1, 4);
  });

  t('English: matching passage scores higher than unrelated', async () => {
    const q = await embedQuery('What is the notice period for terminating the contract?');
    const [match, other] = await embedPassages([
      'Either party may terminate this agreement with 30 days written notice.',
      'The cafeteria serves pasta on Tuesdays and soup on Fridays.'
    ]);
    expect(dot(q, match!)).toBeGreaterThan(dot(q, other!));
  });

  t('Spanish: matching passage scores higher than unrelated', async () => {
    const q = await embedQuery('¿Cuál es el plazo de preaviso para rescindir el contrato?');
    const [match, other] = await embedPassages([
      'Cualquiera de las partes podrá rescindir el contrato con un preaviso de 30 días.',
      'La cafetería sirve pasta los martes y sopa los viernes.'
    ]);
    expect(dot(q, match!)).toBeGreaterThan(dot(q, other!));
  });

  t(
    'batch of 64 passages completes within budget and keeps order',
    async () => {
      const texts = Array.from(
        { length: 64 },
        (_, i) => `Passage number ${i}: the quarterly figure for region ${i} was ${i * 7} units.`
      );
      const start = Date.now();
      const vs = await embedPassages(texts, 16);
      const ms = Date.now() - start;
      expect(vs).toHaveLength(64);
      expect(ms).toBeLessThan(60_000);
      const single = await embedPassages([texts[5]!]);
      expect(dot(vs[5]!, single[0]!)).toBeGreaterThan(0.999);
    },
    120_000
  );
});
