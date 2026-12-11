import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePdf } from './pdf.js';
import type { Block } from './types.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures/pdf');
const parse = (n: string) => parsePdf(new Uint8Array(readFileSync(join(dir, n))));
const tables = (blocks: Block[]) => blocks.filter((b) => b.kind === 'table');

describe('table-aware extraction', () => {
  it('simple 4-column table: one row per line, cells in column order (snapshot)', async () => {
    const doc = await parse('table-simple.pdf');
    const blocks = doc.pages[0]!.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(['text', 'table', 'text']);
    expect(tables(blocks)[0]!.text.split('\n')).toEqual([
      'Region | Q1 2023 | Q2 2023 | Total',
      'North America | 1,200.50 | 1,350.00 | 2,550.50',
      'Europe | 980.25 | 1,010.75 | 1,991.00',
      'Asia Pacific | 640.00 | 705.10 | 1,345.10',
      'Latin America | 210.00 | 95.40 | 305.40'
    ]);
    expect(tables(blocks)[0]!.header).toBe('Region | Q1 2023 | Q2 2023 | Total');
    // surrounding prose stays prose and is not pulled into the table
    expect(blocks[0]!.text).toContain('Revenue by region');
    expect(blocks[2]!.text).toBe('Figures are unaudited and subject to change.');
  });

  it('wide 9-column table with right-aligned numerics (snapshot)', async () => {
    const doc = await parse('table-wide.pdf');
    const t = tables(doc.pages[0]!.blocks);
    expect(t).toHaveLength(1);
    const rows = t[0]!.text.split('\n');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toBe('ID | Item | Category | Unit | Qty | Price | Discount | Tax | Total');
    expect(rows[1]).toBe('A101 | Widget 1 | Hardware | pcs | 10 | 1.99 | 5% | 1.20 | 25.50');
    expect(rows[6]).toBe('A106 | Widget 6 | Hardware | pcs | 60 | 6.99 | 5% | 1.20 | 150.50');
    for (const r of rows) expect(r.split(' | ')).toHaveLength(9);
  });

  it('multi-page table: all parts are tables and the header is carried over', async () => {
    const doc = await parse('table-multipage.pdf');
    const header = 'Invoice | Customer | Date | Amount';
    expect(doc.pages).toHaveLength(3);
    doc.pages.forEach((p, i) => {
      const t = tables(p.blocks);
      expect(t).toHaveLength(1);
      expect(t[0]!.header).toBe(header);
      expect(t[0]!.text.split('\n')[0]).toBe(header);
      expect(t[0]!.continued ?? false).toBe(i > 0);
      expect(t[0]!.text.split('\n')).toHaveLength(39); // header + 38 rows
    });
    expect(tables(doc.pages[1]!.blocks)[0]!.text).toContain('INV-1039 | Customer 39 |');
    expect(tables(doc.pages[2]!.blocks)[0]!.text).not.toContain('INV-1038');
  });

  it('two-column prose is not detected as a table and is read column by column', async () => {
    const doc = await parse('prose-two-column.pdf');
    const blocks = doc.pages[0]!.blocks;
    expect(tables(blocks)).toHaveLength(0);
    const text = blocks.map((b) => b.text).join('\n');
    // left column fully precedes the right column
    expect(text.indexOf('Members agreed')).toBeGreaterThan(text.lastIndexOf('The committee met'));
  });

  it('plain text PDFs produce no tables', async () => {
    const doc = await parse('normal-40.pdf');
    expect(doc.pages.flatMap((p) => tables(p.blocks))).toHaveLength(0);
  });

  it('tables:false falls back to one text block per page', async () => {
    const doc = await parsePdf(new Uint8Array(readFileSync(join(dir, 'table-simple.pdf'))), {
      tables: false
    });
    expect(doc.pages[0]!.blocks.map((b) => b.kind)).toEqual(['text']);
  });

  it('a year-only header row is recorded and carried (and re-prepended in every chunk)', async () => {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const { chunkDocument } = await import('./chunker.js');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const xs = [50, 200, 300, 400, 500];
    const put = (p: ReturnType<typeof doc.addPage>, cells: string[], y: number) =>
      cells.forEach((c, i) => {
        const w = font.widthOfTextAtSize(c, 10);
        p.drawText(c, { x: i === 0 ? xs[0]! : xs[i + 1]! - 14 - w, y, size: 10, font, color: rgb(0, 0, 0) });
      });
    for (let pg = 0; pg < 2; pg++) {
      const p = doc.addPage([595, 842]);
      let y = 780;
      if (pg === 0) {
        put(p, ['Metric', '2021', '2022', '2023'], y);
        y -= 18;
      }
      for (let r = 0; r < 38; r++, y -= 18) put(p, [`Item ${pg}-${r}`, '100', '110', '120'], y);
    }
    const parsed = await parsePdf(new Uint8Array(await doc.save()));
    const header = 'Metric | 2021 | 2022 | 2023';
    const tbs = parsed.pages.flatMap((p) => p.blocks.filter((b) => b.kind === 'table'));
    expect(tbs).toHaveLength(2);
    expect(tbs.map((t) => t.header)).toEqual([header, header]);
    expect(tbs[1]!.continued).toBe(true);
    const chunks = chunkDocument(parsed, { targetTokens: 120, maxTokens: 150 }).filter(
      (c) => c.kind === 'table'
    );
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) expect(c.text.split('\n')[0]).toBe(header);
  });

  it('forms and tables of contents are not emitted as tables', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([595, 842]);
    const form = [
      ['Name:', 'John Smith', 'Date:', '2024-01-05'],
      ['Address:', '12 High Street', 'Phone:', '555 0100'],
      ['Email:', 'john@example.com', 'Ref:', 'A-77']
    ];
    form.forEach((r, i) =>
      r.forEach((c, k) => p.drawText(c, { x: [50, 150, 330, 430][k]!, y: 780 - i * 18, size: 10, font }))
    );
    const toc = [
      ['1. Introduction', '3'],
      ['2. Scope of Work', '5'],
      ['3. Payment Terms', '9'],
      ['4. Termination', '12']
    ];
    toc.forEach((r, i) => {
      p.drawText(r[0]!, { x: 50, y: 600 - i * 18, size: 10, font });
      p.drawText(r[1]!, { x: 450, y: 600 - i * 18, size: 10, font });
    });
    const parsed = await parsePdf(new Uint8Array(await doc.save()));
    expect(parsed.pages[0]!.blocks.map((b) => b.kind)).toEqual(['text']);
    expect(parsed.pages[0]!.blocks[0]!.text).toContain('1. Introduction 3');
  });

  it('running headers and footers are dropped and do not split or pollute tables', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const xs = [50, 200, 300, 400];
    for (let pg = 1; pg <= 5; pg++) {
      const p = doc.addPage([595, 842]);
      p.drawText('ACME Corp Confidential', { x: 50, y: 815, size: 9, font });
      p.drawText(`Page ${pg} of 5`, { x: 250, y: 30, size: 9, font });
      [
        'Item | Qty | Price | Total',
        ...[1, 2, 3, 4].map((r) => `P${pg}R${r} | ${r} | 1.50 | ${r * 1.5}`)
      ].forEach((row, i) =>
        row.split(' | ').forEach((c, k) => p.drawText(c, { x: xs[k]!, y: 700 - i * 18, size: 10, font }))
      );
    }
    const parsed = await parsePdf(new Uint8Array(await doc.save()));
    const all = parsed.pages.flatMap((p) => p.blocks.map((b) => b.text)).join('\n');
    expect(all).not.toContain('ACME');
    expect(all).not.toMatch(/Page \d of 5/);
    for (const p of parsed.pages) {
      expect(p.blocks.map((b) => b.kind)).toEqual(['table']);
      expect(p.blocks[0]!.text.split('\n')).toHaveLength(5);
    }
  });
});
