/** DOCX parser (LUM-011): mammoth -> HTML -> headings, paragraphs, lists and tables. */
import mammoth from 'mammoth';
import { StructuredBuilder } from './structured.js';
import { IngestError, type ParsedDocument } from './types.js';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });

export async function parseDocx(data: Uint8Array): Promise<ParsedDocument> {
  let html: string;
  try {
    html = (await mammoth.convertToHtml({ buffer: Buffer.from(data) })).value;
  } catch {
    throw new IngestError(
      'corrupt',
      "This Word file is corrupt or isn't a valid .docx, so it can't be read."
    );
  }
  const b = new StructuredBuilder();
  const token = /<(\/?)([a-z0-9]+)\b[^>]*>|([^<]+)/gi;
  let buf = '';
  let heading = false;
  let tableDepth = 0;
  let rows: string[][] = [];
  let row: string[] = [];
  let cell: string | undefined;

  const endBlock = () => {
    if (tableDepth > 0) return;
    if (heading) b.heading(buf);
    else b.paragraph(buf);
    buf = '';
    heading = false;
  };

  for (let m = token.exec(html); m; m = token.exec(html)) {
    if (m[3] !== undefined) {
      const t = decode(m[3]);
      if (cell !== undefined) cell += t;
      else buf += t;
      continue;
    }
    const closing = m[1] === '/';
    const tag = (m[2] as string).toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      if (!closing) {
        endBlock();
        heading = true;
      } else endBlock();
    } else if (tag === 'p' || tag === 'li') {
      if (cell !== undefined) {
        if (closing) cell += ' ';
      } else endBlock();
    } else if (tag === 'br') {
      if (cell !== undefined) cell += ' ';
      else buf += '\n';
    } else if (tag === 'table') {
      if (!closing) {
        endBlock();
        tableDepth++;
        if (tableDepth === 1) rows = [];
      } else {
        tableDepth--;
        if (tableDepth === 0) b.table(rows);
      }
    } else if (tag === 'tr') {
      if (!closing) row = [];
      else if (tableDepth === 1) rows.push(row);
    } else if (tag === 'td' || tag === 'th') {
      if (!closing) cell = '';
      else {
        row.push(cell ?? '');
        cell = undefined;
      }
    }
  }
  endBlock();
  return b.build();
}
