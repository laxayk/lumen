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
});
