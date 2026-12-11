/**
 * QA wave 1 review cases (LUM-003, 009, 010). PDFs are generated in memory with pdf-lib.
 * `it.fails` marks defects found in review: each is expected to fail today and should be
 * turned into a normal `it` when the defect is fixed (vitest then flags the stale `fails`).
 */
import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../http';
import { parsePdf } from '../ingest/pdf';
import { createHttpLogger, createLogger } from '../logger';

const draw = (p: PDFPage, s: string, x: number, y: number, f: PDFFont) =>
  p.drawText(s, { x, y, size: 10, font: f, color: rgb(0, 0, 0) });

function row(p: PDFPage, f: PDFFont, cells: string[], xs: number[], y: number, right: number[] = []) {
  cells.forEach((c, i) => {
    if (!c) return;
    const w = f.widthOfTextAtSize(c, 10);
    draw(p, c, right.includes(i) ? (xs[i + 1] ?? (xs[i] ?? 0) + 100) - 14 - w : (xs[i] ?? 0), y, f);
  });
}

async function build(fn: (doc: PDFDocument, font: PDFFont, bold: PDFFont) => void | Promise<void>) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  await fn(doc, font, bold);
  return new Uint8Array(await doc.save());
}

const XS = [50, 200, 300, 400, 500];

describe('QA wave 1: table extraction', () => {
  it('keeps currency symbols, parentheses negatives and percentages verbatim', async () => {
    const pdf = await build((doc, f, b) => {
      const p = doc.addPage([595, 842]);
      row(p, b, ['Line item', 'Q1', 'Q2', 'Notes'], XS, 780, [1, 2]);
      [
        ['Revenue', '$1,234.50', '$2,345.00', 'up'],
        ['COGS', '($500.25)', '(1,200)', 'down'],
        ['Net income', '-$45.10', '-12.5%', 'loss']
      ].forEach((r, i) => row(p, f, r, XS, 764 - i * 16, [1, 2]));
    });
    const t = (await parsePdf(pdf)).pages[0]!.blocks.find((x) => x.kind === 'table')!;
    expect(t.text.split('\n')).toEqual([
      'Line item | Q1 | Q2 | Notes',
      'Revenue | $1,234.50 | $2,345.00 | up',
      'COGS | ($500.25) | (1,200) | down',
      'Net income | -$45.10 | -12.5% | loss'
    ]);
  });

  it('keeps empty cells in place so values stay under the right column', async () => {
    const pdf = await build((doc, f, b) => {
      const p = doc.addPage([595, 842]);
      row(p, b, ['Product', 'Jan', 'Feb', 'Mar'], XS, 780, [1, 2, 3]);
      [
        ['Alpha', '10', '', '30'],
        ['Beta', '', '25', ''],
        ['Gamma', '5', '6', '7']
      ].forEach((r, i) => row(p, f, r, XS, 764 - i * 16, [1, 2, 3]));
    });
    const t = (await parsePdf(pdf)).pages[0]!.blocks.find((x) => x.kind === 'table')!;
    expect(t.text.split('\n')).toEqual([
      'Product | Jan | Feb | Mar',
      'Alpha | 10 |  | 30',
      'Beta |  | 25 | ',
      'Gamma | 5 | 6 | 7'
    ]);
  });

  it('parses a 300-page table document without trouble', async () => {
    const pdf = await build((doc, f) => {
      for (let i = 1; i <= 300; i++) {
        const p = doc.addPage([595, 842]);
        draw(p, `Page ${i} narrative text for the report body. Marker m${i}.`, 50, 800, f);
        for (let r = 0; r < 20; r++)
          row(p, f, [`Item ${r}`, String(r), '1.50', String(r)], XS, 760 - r * 14, [1, 2, 3]);
      }
    });
    const doc = await parsePdf(pdf);
    expect(doc.pages).toHaveLength(300);
    expect(doc.pages[299]!.blocks.map((b) => b.text).join('\n')).toContain('m300');
  });

  // DEFECT: a header row made of years ("2021 | 2022") counts as "numeric", so no header is
  // recorded and continuation pages have no column labels.
  it('records a year-only header row (Metric | 2021 | 2022 | 2023) as the table header', async () => {
    const pdf = await build((doc, f, b) => {
      const p = doc.addPage([595, 842]);
      row(p, b, ['Metric', '2021', '2022', '2023'], XS, 780, [1, 2, 3]);
      [
        ['Revenue', '100', '110', '120'],
        ['Cost', '50', '55', '60'],
        ['Profit', '50', '55', '60']
      ].forEach((r, i) => row(p, f, r, XS, 764 - i * 16, [1, 2, 3]));
    });
    const t = (await parsePdf(pdf)).pages[0]!.blocks.find((x) => x.kind === 'table')!;
    expect(t.header).toBe('Metric | 2021 | 2022 | 2023');
  });
});

describe('QA wave 1: partial scans', () => {
  // DEFECT: page 1 is an image, pages 2-12 are text. Parsing "succeeds" and page 1 has no blocks,
  // so content on the scanned page is silently missing. Expected: an error or a per-page warning.
  it('does not silently drop a scanned page inside a text document', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const pdf = await build(async (doc, f) => {
      const img = await doc.embedPng(png);
      doc.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
      for (let i = 2; i <= 12; i++) {
        draw(
          doc.addPage([595, 842]),
          `Page ${i}: ordinary prose content continues here for the document.`,
          50,
          780,
          f
        );
      }
    });
    const parsed = await parsePdf(pdf).catch(() => undefined);
    // either rejected, or every page carries content
    if (parsed) {
      // accepted only if the gap is recorded so the UI can say "page 1 had no text"
      expect(parsed.emptyPages).toEqual([1]);
    }
  });
});

describe('QA wave 1: logger', () => {
  function capture() {
    const lines: string[] = [];
    const sink = new Writable({
      write(c, _e, cb) {
        lines.push(String(c));
        cb();
      }
    });
    return { lines, logger: createLogger('info', sink) };
  }

  it('redacts top-level and one-level nested body, cookie header and secrets', () => {
    const { lines, logger } = capture();
    logger.info({
      body: 'TOPBODY',
      text: 'TOPTEXT',
      doc: { body: 'NESTBODY' },
      headers: { cookie: 'HDRCOOKIE' },
      env: { SESSION_SECRET: 'SS', GROQ_API_KEY: 'GK', DATABASE_URL: 'postgres://u:pw@h/db' }
    });
    const out = lines.join('');
    for (const s of ['TOPBODY', 'TOPTEXT', 'NESTBODY', 'HDRCOOKIE', '"SS"', '"GK"', 'pw@h']) {
      expect(out).not.toContain(s);
    }
  });

  // DEFECT: redact paths are shallow; nested `text`/`content`, array items and top-level
  // apiKey/GROQ_API_KEY/DATABASE_URL are logged in clear.
  it('redacts document text, content and keys wherever they appear', () => {
    const { lines, logger } = capture();
    logger.info({
      chunk: { text: 'NESTEDTEXT', content: 'NESTEDCONTENT' },
      chunks: [{ text: 'ARRTEXT' }],
      apiKey: 'AK',
      GROQ_API_KEY: 'GK'
    });
    const out = lines.join('');
    for (const s of ['NESTEDTEXT', 'NESTEDCONTENT', 'ARRTEXT', '"AK"', '"GK"']) expect(out).not.toContain(s);
  });

  // DEFECT: the 500 path logs err.message and stack verbatim; library errors (pdf.js, postgres)
  // can embed document or row content.
  it('does not write an unhandled error message into the log', async () => {
    const { lines, logger } = capture();
    const app = express();
    app.use(createHttpLogger(logger));
    app.get('/boom', () => {
      throw new Error('failed parsing: DOCUMENT_SECRET_TEXT');
    });
    app.use(errorHandler);
    const res = await request(app).get('/boom');
    expect(res.status).toBe(500);
    expect(res.text).not.toContain('DOCUMENT_SECRET_TEXT');
    expect(lines.join('')).not.toContain('DOCUMENT_SECRET_TEXT');
  });
});

describe('logger redaction depth and error safety (LUM-003 fix)', () => {
  it('redacts nested objects and arrays several levels deep', () => {
    const lines: string[] = [];
    const logger = createLogger(
      'info',
      new Writable({
        write(c, _e, cb) {
          lines.push(String(c));
          cb();
        }
      })
    );
    logger.info({
      a: { b: { c: { text: 'DEEPTEXT', content: 'DEEPCONTENT' } } },
      hits: [{ chunk: { text: 'ARRNEST' } }, { content: 'ARRCONTENT' }],
      cfg: { nested: { DATABASE_URL: 'postgres://u:DBPW@h/db', apiKey: 'DEEPKEY' } },
      chunks: ['RAWCHUNK']
    });
    const out = lines.join('');
    for (const s of ['DEEPTEXT', 'DEEPCONTENT', 'ARRNEST', 'ARRCONTENT', 'DBPW', 'DEEPKEY', 'RAWCHUNK']) {
      expect(out).not.toContain(s);
    }
  });

  it('logs only error name, code and frames, via both logger.error and pino-http', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      'info',
      new Writable({
        write(c, _e, cb) {
          lines.push(String(c));
          cb();
        }
      })
    );
    const app = express();
    app.use(createHttpLogger(logger));
    app.get('/boom', () => {
      const e = new Error('row: SECRET_ROW_TEXT') as Error & { code: string };
      e.code = '23505';
      throw e;
    });
    app.use(errorHandler);
    await request(app).get('/boom');
    logger.error({ err: new Error('SECOND_SECRET') }, 'x');
    const out = lines.join('');
    expect(out).not.toMatch(/SECRET_ROW_TEXT|SECOND_SECRET/);
    expect(out).toContain('"code":"23505"');
    expect(out).toContain('"name":"Error"');
  });
});
