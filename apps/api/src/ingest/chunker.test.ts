import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chunkDocument, chunkDocumentAsync } from './chunker.js';
import { parsePdf } from './pdf.js';
import { estimateTokens } from './tokens.js';
import { getTokenizer, loadTokenCounter } from '../embed/index.js';
import type { IngestError, Block, ParsedDocument } from './types.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures/pdf');

const sentence = (i: number) => `Sentence number ${i} explains the policy for item ${i * 7} in plain words.`;
const prose = (n: number) => Array.from({ length: n }, (_, i) => sentence(i)).join(' ');
const docOf = (...pages: Block[][]): ParsedDocument => ({
  pages: pages.map((blocks, i) => ({ page: i + 1, blocks }))
});

describe('chunkDocument', () => {
  it('prose: ~400-token chunks with small overlap and correct page', () => {
    const chunks = chunkDocument(docOf([], [{ kind: 'text', text: prose(300) }]));
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(c.page).toBe(2);
      expect(c.kind).toBe('text');
      expect(c.tokenCount).toBeLessThanOrEqual(400);
    }
    // all but the last are reasonably full
    for (const c of chunks.slice(0, -1)) expect(c.tokenCount).toBeGreaterThan(300);
    // overlap: the start of chunk n+1 appears at the end of chunk n
    for (let i = 0; i + 1 < chunks.length; i++) {
      const firstSentence = chunks[i + 1]!.text.split(/(?<=\.)\s/)[0]!;
      expect(chunks[i]!.text).toContain(firstSentence);
    }
  });

  it('tiny document yields exactly one chunk', () => {
    const chunks = chunkDocument(docOf([{ kind: 'text', text: 'A single short paragraph.' }]));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ page: 1, kind: 'text', text: 'A single short paragraph.' });
  });

  it('empty document yields no chunks', () => {
    expect(chunkDocument(docOf([{ kind: 'text', text: '  \n ' }]))).toEqual([]);
  });

  it('never crosses pages or sections', () => {
    const chunks = chunkDocument(
      docOf(
        [{ kind: 'text', text: 'Page one text.', section: 'A' }],
        [
          { kind: 'text', text: 'Page two intro.', section: 'A' },
          { kind: 'text', text: 'Page two other section.', section: 'B' }
        ]
      )
    );
    expect(chunks.map((c) => [c.page, c.section])).toEqual([
      [1, 'A'],
      [2, 'A'],
      [2, 'B']
    ]);
  });

  it('long table: whole rows and the header in every chunk', () => {
    const header = 'Id | Name | Amount';
    const rows = Array.from({ length: 300 }, (_, i) => `R${i} | Customer ${i} | ${i * 13}.50`);
    const block: Block = { kind: 'table', header, text: [header, ...rows].join('\n') };
    const chunks = chunkDocument(docOf([block]));
    expect(chunks.length).toBeGreaterThan(2);
    const seen: string[] = [];
    for (const c of chunks) {
      const lines = c.text.split('\n');
      expect(c.kind).toBe('table');
      expect(lines[0]).toBe(header);
      for (const l of lines.slice(1)) {
        expect(rows).toContain(l); // an exact, unsplit row
        seen.push(l);
      }
    }
    expect(seen).toEqual(rows); // nothing lost, nothing duplicated, order kept
  });

  it('oversized text units and rows are split, never exceed the limit', () => {
    const giant = 'x'.repeat(5000);
    const chunks = chunkDocument(
      docOf([
        { kind: 'text', text: `${giant}\n${prose(5)}` },
        { kind: 'table', header: 'a | b', text: `a | b\nrow | ${giant}` }
      ]),
      { maxTokens: 100, targetTokens: 80 }
    );
    for (const c of chunks) expect(estimateTokens(c.text)).toBeLessThanOrEqual(100);
    expect(chunks.map((c) => c.text).join('')).toContain('x'.repeat(50));
  });

  it('property: no chunk exceeds the limit, page numbers stay valid (random documents)', () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const word = () => 'abcdefghijklmnop'.slice(0, 1 + Math.floor(rnd() * 12)) + Math.floor(rnd() * 99);
    for (let run = 0; run < 60; run++) {
      const pages: Block[][] = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => {
        const blocks: Block[] = [];
        for (let b = 0; b < 1 + Math.floor(rnd() * 3); b++) {
          const n = Math.floor(rnd() * 900);
          if (rnd() < 0.4) {
            const header = 'c1 | c2 | c3';
            const rows = Array.from({ length: Math.floor(rnd() * 120) }, () =>
              [word(), word(), word()].join(' | ')
            );
            blocks.push({ kind: 'table', header, text: [header, ...rows].join('\n') });
          } else {
            const words = Array.from({ length: n }, word);
            blocks.push({ kind: 'text', text: words.join(rnd() < 0.5 ? ' ' : '. ') });
          }
        }
        return blocks;
      });
      const max = 60 + Math.floor(rnd() * 440);
      const chunks = chunkDocument(docOf(...pages), {
        maxTokens: max,
        targetTokens: Math.floor(max * 0.8),
        overlapTokens: Math.floor(rnd() * 40)
      });
      for (const c of chunks) {
        expect(estimateTokens(c.text)).toBeLessThanOrEqual(max);
        expect(c.tokenCount).toBe(estimateTokens(c.text));
        expect(c.page).toBeGreaterThanOrEqual(1);
        expect(c.page).toBeLessThanOrEqual(pages.length);
      }
    }
  });

  it('real PDF: multi-page table chunks keep header and page numbers', async () => {
    const doc = await parsePdf(new Uint8Array(readFileSync(join(fixtures, 'table-multipage.pdf'))));
    const chunks = chunkDocument(doc, { targetTokens: 200, maxTokens: 250 });
    const tableChunks = chunks.filter((c) => c.kind === 'table');
    expect(new Set(tableChunks.map((c) => c.page))).toEqual(new Set([1, 2, 3]));
    for (const c of tableChunks) {
      expect(c.text.startsWith('Invoice | Customer | Date | Amount\n')).toBe(true);
      for (const l of c.text.split('\n').slice(1)) expect(l.split(' | ')).toHaveLength(4);
    }
    // page 2 rows are on page 2
    const p2 = tableChunks
      .filter((c) => c.page === 2)
      .map((c) => c.text)
      .join('\n');
    expect(p2).toContain('INV-1039');
    expect(p2).not.toContain('INV-1038');
  });

  it('real tokenizer: chunks incl. "passage: " prefix and special tokens stay under 512', async (ctx) => {
    let count: (t: string) => number;
    try {
      count = await loadTokenCounter();
    } catch {
      return ctx.skip(); // model not available offline
    }
    const tok = await getTokenizer();
    const text = Array.from(
      { length: 600 },
      (_, i) => `Clause ${i}.${i % 7} requires payment of $${i * 125}.50 within 30 days; ¿qué pasa después?`
    ).join(' ');
    const chunks = chunkDocument(docOf([{ kind: 'text', text }]), { countTokens: count });
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.tokenCount).toBe(count(c.text));
      expect(c.tokenCount).toBeLessThanOrEqual(400);
      expect((tok.encode('passage: ' + c.text) as number[]).length).toBeLessThanOrEqual(512);
    }
  }, 120_000);

  it('clamps maxTokens so content + embedder overhead never exceeds 512', () => {
    const chunks = chunkDocument(docOf([{ kind: 'text', text: prose(400) }]), {
      maxTokens: 5000,
      targetTokens: 5000
    });
    for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(506);
  });

  it('async variant returns the same chunks and yields to the event loop', async () => {
    const doc = docOf([{ kind: 'text', text: prose(900) }]);
    const a = await chunkDocumentAsync(doc);
    expect(a).toEqual(chunkDocument(doc));
    expect(a.length).toBeGreaterThan(25); // at least one yield happened
  });

  it('rejects documents above the total character cap with a readable error', () => {
    const big = { kind: 'text' as const, text: 'a '.repeat(1_600_000) };
    expect(() => chunkDocument(docOf([big, big]))).toThrowError(/too much text/);
    try {
      chunkDocument(docOf([big, big]));
    } catch (e) {
      expect((e as IngestError).code).toBe('unsupported');
    }
  });

  it('CJK without sentence punctuation and unbroken text stay within the limit and are fast (real tokenizer)', async (ctx) => {
    let count: (t: string) => number;
    try {
      count = await loadTokenCounter();
    } catch {
      return ctx.skip();
    }
    for (const text of [
      '会社の年次報告書と財務結果はここにあります契約期間は三十日です'.repeat(8000),
      'x'.repeat(100_000)
    ]) {
      const t0 = Date.now();
      const chunks = chunkDocument(docOf([{ kind: 'text', text }]), { countTokens: count });
      expect(Date.now() - t0).toBeLessThan(10_000); // was 23-72 s before the fix
      for (const c of chunks) expect(c.tokenCount).toBeLessThanOrEqual(480);
      expect(chunks.map((c) => c.text).join('').length).toBeGreaterThan(text.length * 0.99);
    }
  }, 120_000);

  it('merges a tiny heading-only chunk into the following chunk of the same page', () => {
    const chunks = chunkDocument(
      docOf(
        [{ kind: 'text', text: 'FAQ' }],
        [
          { kind: 'text', text: 'FAQ' },
          { kind: 'table', header: 'Q | A', text: 'Q | A\nHours | 9 to 5' }
        ]
      )
    );
    // page 1 has nothing to merge into: the heading stays; on page 2 it becomes the table caption
    expect(chunks.map((c) => [c.page, c.kind, c.text.split('\n')[0]])).toEqual([
      [1, 'text', 'FAQ'],
      [2, 'table', 'FAQ']
    ]);
    expect(chunks[1]!.text).toBe('FAQ\nQ | A\nHours | 9 to 5');
    const prose = chunkDocument(
      docOf([
        { kind: 'text', text: 'FAQ' },
        {
          kind: 'text',
          text: 'Answers about opening hours and refunds are collected here for convenience.',
          section: 'Hours'
        }
      ])
    );
    expect(prose).toHaveLength(1); // a section-less heading joins the next chunk and takes its section
    expect(prose[0]).toMatchObject({ section: 'Hours' });
    expect(prose[0]!.text.startsWith('FAQ\nAnswers')).toBe(true);
    const labelled = chunkDocument(
      docOf([
        { kind: 'text', text: 'Short note', section: 'A' },
        { kind: 'text', text: 'Another section with enough words to stand on its own here.', section: 'B' }
      ])
    );
    expect(labelled).toHaveLength(2); // different sections are never blended
  });

  it('prepends a short caption line to every chunk of the table that follows', () => {
    const header = 'Month | Sales';
    const rows = Array.from({ length: 200 }, (_, i) => `M${i} | ${i * 10}`);
    const chunks = chunkDocument(
      docOf([
        {
          kind: 'text',
          text: 'Long introductory paragraph about the region. It ends here.\nQuarterly detail (Europe)'
        },
        { kind: 'table', header, text: [header, ...rows].join('\n') }
      ]),
      { targetTokens: 100, maxTokens: 150 }
    );
    const tables = chunks.filter((c) => c.kind === 'table');
    expect(tables.length).toBeGreaterThan(2);
    for (const c of tables) {
      expect(c.text.startsWith(`Quarterly detail (Europe)\n${header}\n`)).toBe(true);
      expect(c.tokenCount).toBeLessThanOrEqual(150);
    }
    // a sentence is not mistaken for a caption
    const noCaption = chunkDocument(
      docOf([
        { kind: 'text', text: 'This is a full sentence.' },
        { kind: 'table', header, text: `${header}\nA | 1` }
      ])
    );
    expect(noCaption.find((c) => c.kind === 'table')!.text.startsWith(header)).toBe(true);
  });
});
