/** TXT and Markdown parsers (LUM-011). Single logical page; markdown headings become sections. */
import { StructuredBuilder } from './structured.js';
import { IngestError, type ParsedDocument } from './types.js';

const BAD_ENCODING = "This file isn't valid UTF-8 text. Re-save it as UTF-8 and upload it again.";

/** Decodes UTF-8 (BOM tolerated) or UTF-16 (BOM required); rejects anything else, never guesses. */
export function decodeText(data: Uint8Array): string {
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe)
    return new TextDecoder('utf-16le').decode(data.subarray(2));
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff)
    return new TextDecoder('utf-16be').decode(data.subarray(2));
  if (data.includes(0)) throw new IngestError('bad_encoding', BAD_ENCODING);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data).replace(/^\uFEFF/, '');
  } catch {
    throw new IngestError('bad_encoding', BAD_ENCODING);
  }
}

export function parseTxt(data: Uint8Array): ParsedDocument {
  const b = new StructuredBuilder();
  const text = decodeText(data).replace(/\r\n?/g, '\n');
  for (const para of text.split(/\n{2,}/)) b.paragraph(para);
  return b.build();
}

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());
const isTableLine = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSeparator = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

export function parseMarkdown(data: Uint8Array): ParsedDocument {
  const b = new StructuredBuilder();
  const lines = decodeText(data).replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length) b.paragraph(para.join('\n'));
    para = [];
  };
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      para.push(line);
      continue;
    }
    if (inFence) {
      para.push(line);
      continue;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      b.heading(h[2] as string);
      continue;
    }
    if (isTableLine(line) && isSeparator(lines[i + 1] ?? '')) {
      flush();
      const rows = [splitRow(line)];
      i += 2;
      while (i < lines.length && isTableLine(lines[i] as string)) rows.push(splitRow(lines[i++] as string));
      i--;
      b.table(rows);
      continue;
    }
    if (line.trim() === '') flush();
    else para.push(line);
  }
  flush();
  return b.build();
}
