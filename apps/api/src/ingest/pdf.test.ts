import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePdf } from './pdf.js';
import { IngestError } from './types.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures/pdf');
const load = (n: string) => new Uint8Array(readFileSync(join(dir, n)));
const fail = async (n: string) =>
  parsePdf(load(n)).then(
    () => undefined,
    (e: unknown) => e
  );

describe('parsePdf', () => {
  it('extracts 40 pages with correct page numbers', async () => {
    const doc = await parsePdf(load('normal-40.pdf'));
    expect(doc.pages).toHaveLength(40);
    doc.pages.forEach((p, i) => {
      expect(p.page).toBe(i + 1);
      const text = p.blocks.map((b) => b.text).join('\n');
      expect(text).toContain(`Marker token zebra-${i + 1} appears only on page ${i + 1}.`);
      expect(text).not.toContain(`zebra-${i + 2} `);
    });
  });

  it('handles a 120-page file page by page', async () => {
    const before = process.memoryUsage().heapUsed;
    const doc = await parsePdf(load('long-120.pdf'));
    expect(doc.pages).toHaveLength(120);
    expect(doc.pages[119]?.blocks[0]?.text).toContain('zebra-120');
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(200 * 1024 * 1024);
  });

  it('rejects scanned PDFs with the exact message', async () => {
    const e = await fail('scanned.pdf');
    expect(e).toBeInstanceOf(IngestError);
    expect((e as IngestError).code).toBe('scanned');
    expect((e as IngestError).message).toBe("No text layer found. Scanned PDFs aren't supported yet.");
  });

  it('rejects password-protected PDFs', async () => {
    const e = (await fail('encrypted.pdf')) as IngestError;
    expect(e).toBeInstanceOf(IngestError);
    expect(e.code).toBe('encrypted');
    expect(e.message).toMatch(/password-protected/);
  });

  it.each(['corrupt.pdf', 'not-a-pdf.pdf'])('rejects corrupt file %s', async (n) => {
    const e = (await fail(n)) as IngestError;
    expect(e).toBeInstanceOf(IngestError);
    expect(e.code).toBe('corrupt');
    expect(e.message).toMatch(/corrupt/);
  });

  it.each(['empty-blank.pdf', 'empty-no-pages.pdf'])('rejects empty file %s', async (n) => {
    const e = (await fail(n)) as IngestError;
    expect(e).toBeInstanceOf(IngestError);
    expect(e.code).toBe('empty');
  });

  it('does not mutate the caller buffer', async () => {
    const buf = load('normal-40.pdf');
    const len = buf.length;
    await parsePdf(buf);
    expect(buf.length).toBe(len);
  });

  it('records image-only pages inside a text PDF, and rejects when too many are scans', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const make = async (total: number, scanned: Set<number>) => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const img = await doc.embedPng(png);
      for (let i = 1; i <= total; i++) {
        const p = doc.addPage([595, 842]);
        if (scanned.has(i)) p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
        else
          p.drawText(`Page ${i} has ordinary text content for the test.`, { x: 50, y: 780, size: 11, font });
      }
      return new Uint8Array(await doc.save());
    };
    const ok = await parsePdf(await make(12, new Set([1, 7])));
    expect(ok.emptyPages).toEqual([1, 7]);
    expect(ok.pages).toHaveLength(12);
    const bad = (await parsePdf(await make(10, new Set([1, 2, 3]))).catch((e: unknown) => e)) as IngestError;
    expect(bad).toBeInstanceOf(IngestError);
    expect(bad.code).toBe('scanned');
    expect(bad.message).toMatch(/3 of 10 pages/);
    expect((await parsePdf(load('normal-40.pdf'))).emptyPages).toBeUndefined();
  });
});
