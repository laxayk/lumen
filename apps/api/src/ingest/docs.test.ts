import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDocx } from './docx.js';
import { parseMarkdown, parseTxt } from './text.js';
import { IngestError } from './types.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures/docs');
const load = (n: string) => new Uint8Array(readFileSync(join(dir, n)));

describe('docx', () => {
  it('headings become sections, table rows are pipe-separated', async () => {
    const doc = await parseDocx(load('agreement.docx'));
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]!.page).toBe(1);
    const blocks = doc.pages[0]!.blocks;
    expect(blocks.map((b) => [b.kind, b.section])).toEqual([
      ['text', 'Service Agreement'],
      ['text', 'Payment Terms'],
      ['table', 'Payment Terms'],
      ['text', 'Termination']
    ]);
    expect(blocks[1]!.text).toBe('Payment Terms\nInvoices are payable within 30 days & include VAT.');
    expect(blocks[2]).toMatchObject({
      header: 'Plan | Seats | Price',
      text: 'Plan | Seats | Price\nBasic | 5 | 49.00\nPro | 25 | 199.00'
    });
  });

  it('rejects a non-docx file with a clear message', async () => {
    const e = await parseDocx(load('not-a-docx.docx')).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(IngestError);
    expect((e as IngestError).code).toBe('corrupt');
  });
});

describe('txt', () => {
  it('normalises whitespace and splits paragraphs', () => {
    const doc = parseTxt(load('notes.txt'));
    expect(doc.pages[0]!.blocks).toHaveLength(1);
    expect(doc.pages[0]!.blocks[0]!.text).toBe(
      'First paragraph of notes.\nSecond paragraph with odd spacing.\nThird paragraph.'
    );
  });

  it('decodes UTF-16 with BOM', () => {
    expect(parseTxt(load('utf16.txt')).pages[0]!.blocks[0]!.text).toBe('Hola señor');
  });

  it('rejects non-UTF-8 bytes with a clear message instead of garbling', () => {
    expect(() => parseTxt(load('latin1.txt'))).toThrowError(/valid UTF-8/);
    try {
      parseTxt(load('latin1.txt'));
    } catch (e) {
      expect((e as IngestError).code).toBe('bad_encoding');
    }
  });

  it('empty file is rejected', () => {
    expect(() => parseTxt(new Uint8Array())).toThrowError(IngestError);
  });
});

describe('markdown', () => {
  it('headings -> sections, pipe table -> table block, fenced # is not a heading', () => {
    const blocks = parseMarkdown(load('guide.md')).pages[0]!.blocks;
    expect(blocks.map((b) => [b.kind, b.section])).toEqual([
      ['text', 'User Guide'],
      ['text', 'Installation'],
      ['table', 'Installation'],
      ['text', 'Usage']
    ]);
    expect(blocks[2]).toMatchObject({
      header: 'Option | Default',
      text: 'Option | Default\nport | 8080\ndebug | false'
    });
    expect(blocks[3]!.text).toContain('# not a heading');
    expect(blocks[3]!.section).toBe('Usage');
  });

  it('rejects a zip bomb quickly without inflating it fully', async () => {
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types/>');
    zip.file('word/document.xml', Buffer.alloc(120 * 1024 * 1024, 0x61)); // 120 MB of "a", ~120 KB zipped
    const bomb = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const t0 = Date.now();
    const e = (await parseDocx(bomb).catch((x: unknown) => x)) as IngestError;
    expect(e).toBeInstanceOf(IngestError);
    expect(e.message).toMatch(/unreasonable size/);
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 60_000);
});
