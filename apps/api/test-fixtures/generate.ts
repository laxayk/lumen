/**
 * Regenerates the PDF test fixtures. All content is synthetic (no copyrighted material).
 *   npx tsx apps/api/test-fixtures/generate.ts
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

const out = join(dirname(fileURLToPath(import.meta.url)), 'pdf');
mkdirSync(out, { recursive: true });
const save = (name: string, bytes: Uint8Array) => writeFileSync(join(out, name), bytes);

async function newDoc() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return { doc, font, bold };
}

const text = (p: PDFPage, s: string, x: number, y: number, font: PDFFont, size = 11) =>
  p.drawText(s, { x, y, size, font, color: rgb(0, 0, 0) });

/** Draws a table. Numeric columns (index in `rightAlign`) are right-aligned to the column's right edge. */
export function drawTable(
  p: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  rows: string[][],
  colX: number[],
  topY: number,
  rightAlign: number[] = [],
  opts: { rowH?: number; size?: number; header?: boolean } = {}
): number {
  const rowH = opts.rowH ?? 18;
  const size = opts.size ?? 10;
  let y = topY;
  rows.forEach((row, r) => {
    const f = r === 0 && opts.header !== false ? bold : font;
    row.forEach((cell, c) => {
      const left = colX[c] ?? 0;
      const right = colX[c + 1] !== undefined ? (colX[c + 1] as number) - 14 : left + 90;
      const w = f.widthOfTextAtSize(cell, size);
      text(p, cell, rightAlign.includes(c) ? right - w : left, y, f, size);
    });
    y -= rowH;
  });
  return y;
}

async function textPdf(name: string, pages: number) {
  const { doc, font } = await newDoc();
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595, 842]);
    text(p, `Section ${i}. This is page ${i} of ${pages} in the synthetic test document.`, 50, 780, font);
    text(p, `Marker token zebra-${i} appears only on page ${i}.`, 50, 760, font);
  }
  save(name, await doc.save());
}

// 1x1 transparent-ish PNG for image-only pages.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

// ---- Minimal RC4-40 (V1/R2) encrypted PDF, user password "secret", written by hand ----
const PAD = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
const md5 = (...b: Buffer[]) => createHash('md5').update(Buffer.concat(b)).digest();
function rc4(key: Buffer, data: Buffer): Buffer {
  const S = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + (S[i] as number) + (key[i % key.length] as number)) & 255;
    [S[i], S[j]] = [S[j] as number, S[i] as number];
  }
  const o = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k++) {
    a = (a + 1) & 255;
    b = (b + (S[a] as number)) & 255;
    [S[a], S[b]] = [S[b] as number, S[a] as number];
    o[k] = (data[k] as number) ^ (S[((S[a] as number) + (S[b] as number)) & 255] as number);
  }
  return o;
}
const padPw = (pw: string) => Buffer.concat([Buffer.from(pw, 'latin1'), PAD]).subarray(0, 32);

function encryptedPdf(): Buffer {
  const id = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const P = -4;
  const O = rc4(md5(padPw('owner')).subarray(0, 5), padPw('secret'));
  const pBytes = Buffer.alloc(4);
  pBytes.writeInt32LE(P);
  const fileKey = md5(padPw('secret'), O, pBytes, id).subarray(0, 5);
  const U = rc4(fileKey, PAD);
  const objKey = (n: number) =>
    md5(fileKey, Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0])).subarray(0, 10);
  const content = rc4(objKey(4), Buffer.from('BT /F1 12 Tf 50 750 Td (Confidential text) Tj ET'));
  const hex = (b: Buffer) => `<${b.toString('hex')}>`;
  const objs: Buffer[] = [];
  const add = (s: string | Buffer) => objs.push(Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1'));
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'
  );
  add(
    Buffer.concat([
      Buffer.from(`<< /Length ${content.length} >>\nstream\n`),
      content,
      Buffer.from('\nendstream')
    ])
  );
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  add(`<< /Filter /Standard /V 1 /R 2 /O ${hex(O)} /U ${hex(U)} /P ${P} >>`);
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let pos = parts[0]?.length ?? 0;
  objs.forEach((o, i) => {
    offsets.push(pos);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    parts.push(b);
    pos += b.length;
  });
  let xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [${hex(id)} ${hex(id)}] >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}

async function main() {
  await textPdf('normal-40.pdf', 40);
  await textPdf('long-120.pdf', 120);

  {
    const { doc } = await newDoc();
    const img = await doc.embedPng(PNG_1PX);
    for (let i = 0; i < 3; i++)
      doc.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
    save('scanned.pdf', await doc.save());
  }
  {
    const { doc } = await newDoc();
    doc.addPage([595, 842]);
    save('empty-blank.pdf', await doc.save());
  }
  {
    const doc = await PDFDocument.create();
    save('empty-no-pages.pdf', await doc.save());
  }
  save('encrypted.pdf', encryptedPdf());
  writeFileSync(
    join(out, 'corrupt.pdf'),
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 99 0 R >>\nthis is not a real pdf\n'
  );
  writeFileSync(join(out, 'not-a-pdf.pdf'), 'hello, I am a text file renamed to .pdf');

  // ---- Tables (LUM-010) ----
  {
    const { doc, font, bold } = await newDoc();
    const p = doc.addPage([595, 842]);
    text(p, 'Annual report. Revenue by region.', 50, 790, bold, 14);
    text(p, 'The table below summarises revenue in thousands of dollars.', 50, 770, font);
    drawTable(
      p,
      font,
      bold,
      [
        ['Region', 'Q1 2023', 'Q2 2023', 'Total'],
        ['North America', '1,200.50', '1,350.00', '2,550.50'],
        ['Europe', '980.25', '1,010.75', '1,991.00'],
        ['Asia Pacific', '640.00', '705.10', '1,345.10'],
        ['Latin America', '210.00', '95.40', '305.40']
      ],
      [50, 200, 300, 400, 500],
      740,
      [1, 2, 3]
    );
    text(p, 'Figures are unaudited and subject to change.', 50, 620, font);
    save('table-simple.pdf', await doc.save());
  }
  {
    const { doc, font, bold } = await newDoc();
    const p = doc.addPage([842, 595]);
    const header = ['ID', 'Item', 'Category', 'Unit', 'Qty', 'Price', 'Discount', 'Tax', 'Total'];
    const rows = [header];
    for (let i = 1; i <= 6; i++)
      rows.push([
        `A${100 + i}`,
        `Widget ${i}`,
        'Hardware',
        'pcs',
        `${i * 10}`,
        `${i}.99`,
        '5%',
        '1.20',
        `${i * 25}.50`
      ]);
    drawTable(p, font, bold, rows, [30, 80, 180, 270, 330, 390, 460, 540, 600, 700], 540, [4, 5, 6, 7, 8], {
      size: 9
    });
    save('table-wide.pdf', await doc.save());
  }
  {
    const { doc, font, bold } = await newDoc();
    const header = ['Invoice', 'Customer', 'Date', 'Amount'];
    const colX = [50, 150, 330, 430, 530];
    let n = 1;
    for (let pg = 0; pg < 3; pg++) {
      const p = doc.addPage([595, 842]);
      text(p, `Ledger page ${pg + 1}`, 50, 800, bold, 13);
      const rows = pg === 0 ? [header] : []; // header ONLY on page 1: continuation pages have none
      for (let r = 0; r < 38; r++, n++)
        rows.push([`INV-${1000 + n}`, `Customer ${n}`, `2023-0${(n % 9) + 1}-1${n % 9}`, `${n * 37}.25`]);
      drawTable(p, font, bold, rows, colX, 760, [3], { header: pg === 0 });
    }
    save('table-multipage.pdf', await doc.save());
  }
  {
    // Two-column prose: lines at the same y on both sides; must NOT be detected as a table.
    const { doc, font } = await newDoc();
    const p = doc.addPage([595, 842]);
    const left =
      'The committee met in the spring to discuss the long term plan for the library and its collections'.split(
        ' '
      );
    const right =
      'Members agreed that a new reading room would benefit the whole community and attract visitors'.split(
        ' '
      );
    const wrap = (words: string[]) => {
      const lines: string[] = [];
      let cur = '';
      for (const w of words) {
        if (font.widthOfTextAtSize(`${cur} ${w}`, 11) > 220) {
          lines.push(cur.trim());
          cur = w;
        } else cur += ` ${w}`;
      }
      lines.push(cur.trim());
      return lines;
    };
    // repeat the paragraphs to get a realistic column of ~20 lines
    const l = wrap([...left, ...left, ...left, ...left]);
    const r = wrap([...right, ...right, ...right, ...right]);
    for (let i = 0; i < Math.max(l.length, r.length); i++) {
      if (l[i]) text(p, l[i] as string, 50, 780 - i * 16, font);
      if (r[i]) text(p, r[i] as string, 320, 780 - i * 16, font);
    }
    save('prose-two-column.pdf', await doc.save());
  }
}

await main();
