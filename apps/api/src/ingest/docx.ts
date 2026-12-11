/** DOCX parser (LUM-011): mammoth -> HTML -> headings, paragraphs, lists and tables. */
import JSZip from 'jszip';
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

/** Total uncompressed size a .docx may expand to (zip-bomb guard; real documents are far below). */
export const MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

/**
 * Inflates every entry through a counter and aborts as soon as the running total passes the cap,
 * so a tiny zip that expands to hundreds of MB is rejected without ever holding it in memory.
 * The declared sizes are not trusted (a hostile archive can lie about them).
 */
/** JSZip's streaming helper exists at runtime but is missing from its type definitions. */
interface ZipStream {
  on(event: 'data', cb: (chunk: Uint8Array) => void): ZipStream;
  on(event: 'error', cb: (err: unknown) => void): ZipStream;
  on(event: 'end', cb: () => void): ZipStream;
  pause(): ZipStream;
  resume(): ZipStream;
}
interface WithStream {
  internalStream(type: 'uint8array'): ZipStream;
}

async function assertSafeZip(data: Uint8Array): Promise<void> {
  const tooBig = () =>
    new IngestError('unsupported', 'This Word file expands to an unreasonable size and was rejected.');
  const zip = await JSZip.loadAsync(data);
  let total = 0;
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    await new Promise<void>((resolve, reject) => {
      const stream = (entry as unknown as WithStream).internalStream('uint8array');
      stream
        .on('data', (chunk: Uint8Array) => {
          total += chunk.length;
          if (total > MAX_DOCX_UNCOMPRESSED_BYTES) {
            stream.pause();
            reject(tooBig());
          }
        })
        .on('error', reject)
        .on('end', resolve)
        .resume();
    });
  }
}

export async function parseDocx(data: Uint8Array): Promise<ParsedDocument> {
  try {
    await assertSafeZip(data);
  } catch (err) {
    if (err instanceof IngestError) throw err;
    throw new IngestError(
      'corrupt',
      "This Word file is corrupt or isn't a valid .docx, so it can't be read."
    );
  }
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
