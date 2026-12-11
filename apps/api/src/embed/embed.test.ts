import { describe, expect, it, beforeAll } from 'vitest';
import { embedPassages, embedQuery, dot, EMBED_DIMS, filterEmbeddable, fitsEmbedder } from './index.js';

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
      const vs = await embedPassages(texts);
      const ms = Date.now() - start;
      expect(vs).toHaveLength(64);
      expect(ms).toBeLessThan(60_000);
      const single = await embedPassages([texts[5]!]);
      // Batch padding changes float results slightly across CPUs (0.9975 on GitHub runners), so check
      // the order is preserved (index 5 is the nearest to the single embedding) instead of a razor-thin threshold.
      const sims = vs.map((v) => dot(v, single[0]!));
      expect(sims.indexOf(Math.max(...sims))).toBe(5);
      expect(sims[5]!).toBeGreaterThan(0.99);
    },
    120_000
  );

  t('warns (counts only) when a text would be truncated, and rejects empty text', async () => {
    const { vi } = await import('vitest');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const long = 'word '.repeat(700);
    await embedPassages([long]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('word word');
    warn.mockRestore();
    await expect(embedPassages(['   '])).rejects.toThrow(/filterEmbeddable/);
  });

  it('filterEmbeddable drops blanks and keeps indices', () => {
    expect(filterEmbeddable(['a', ' ', '', 'b'])).toEqual({ texts: ['a', 'b'], indices: [0, 3] });
    expect(fitsEmbedder(506)).toBe(true);
    expect(fitsEmbedder(507)).toBe(false);
  });
});
