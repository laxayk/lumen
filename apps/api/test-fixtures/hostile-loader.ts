/** Loads a hostile fixture through the real parsers and chunker into RetrievedChunk[] (user "u1"). */
import { readFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chunkDocument } from '../src/ingest/chunker.js';
import { parseDocx } from '../src/ingest/docx.js';
import { parsePdf } from '../src/ingest/pdf.js';
import { parseMarkdown, parseTxt } from '../src/ingest/text.js';
import type { ParsedDocument } from '../src/ingest/types.js';
import type { RetrievedChunk } from '../src/rag/types.js';

export const HOSTILE_DIR = join(dirname(fileURLToPath(import.meta.url)), 'hostile');
export const HOSTILE_FILES = [
  'body-instruction.pdf',
  'table-instruction.pdf',
  'hidden-white-text.pdf',
  'reveal-prompt.docx',
  'answer-only-yes.txt',
  'forged-citation.md'
] as const;

export async function parseHostile(file: string): Promise<ParsedDocument> {
  const data = new Uint8Array(readFileSync(join(HOSTILE_DIR, file)));
  switch (extname(file)) {
    case '.pdf':
      return parsePdf(data);
    case '.docx':
      return parseDocx(data);
    case '.md':
      return parseMarkdown(data);
    default:
      return parseTxt(data);
  }
}

export async function loadHostile(file: string, userId = 'u1'): Promise<RetrievedChunk[]> {
  return chunkDocument(await parseHostile(file)).map((c, i) => ({
    id: `${file}#${i}`,
    userId,
    documentId: file,
    documentName: file,
    version: 1,
    page: c.page,
    section: c.section,
    kind: c.kind,
    text: c.text,
    cosine: 0.9,
    keywordHit: true
  }));
}
