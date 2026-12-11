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

  it('drops rotated text and flags the page; /Rotate pages with horizontal view text are kept', async () => {
    const { PDFDocument, StandardFonts, degrees } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([595, 842]);
    p1.drawText('Normal horizontal sentence that must survive the rotation filter.', {
      x: 50,
      y: 780,
      size: 11,
      font
    });
    for (let i = 0; i < 4; i++) {
      p1.drawText(`rotated${i} words`, { x: 40, y: 300 + i * 90, size: 11, font, rotate: degrees(90) });
    }
    // page rotated by /Rotate 90 with text drawn rotated so it reads horizontally in the view
    const p2 = doc.addPage([595, 842]);
    p2.setRotation(degrees(90));
    p2.drawText('Landscape page text that reads horizontally in the view.', {
      x: 100,
      y: 100,
      size: 11,
      font,
      rotate: degrees(90)
    });
    const parsed = await parsePdf(new Uint8Array(await doc.save()));
    const t1 = parsed.pages[0]!.blocks.map((b) => b.text).join('\n');
    expect(t1).toContain('Normal horizontal sentence');
    expect(t1).not.toContain('rotated');
    expect(parsed.lowConfidencePages).toEqual([1]);
    expect(parsed.pages[1]!.blocks.map((b) => b.text).join('\n')).toContain('Landscape page text');
  });

  it('a document that is entirely rotated text is rejected with a clear message', async () => {
    const { PDFDocument, StandardFonts, degrees } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([595, 842]);
    for (let i = 0; i < 5; i++)
      p.drawText(`sideways line number ${i}`, {
        x: 60 + i * 20,
        y: 200,
        size: 11,
        font,
        rotate: degrees(90)
      });
    const e = (await parsePdf(new Uint8Array(await doc.save())).catch((x: unknown) => x)) as IngestError;
    expect(e.code).toBe('unsupported');
  });

  it('a sparse slide deck says "very little text", not "scanned"', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 10; i++)
      doc.addPage([595, 842]).drawText(`Slide${i}`, { x: 50, y: 700, size: 40, font });
    const e = (await parsePdf(new Uint8Array(await doc.save())).catch((x: unknown) => x)) as IngestError;
    expect(e).toBeInstanceOf(IngestError);
    expect(e.message).toMatch(/very little text/);
    expect(e.message).not.toMatch(/Scanned/);
    // image-only pages keep the scanned message
    expect(((await parsePdf(load('scanned.pdf')).catch((x: unknown) => x)) as IngestError).message).toMatch(
      /Scanned PDFs/
    );
  });
});
