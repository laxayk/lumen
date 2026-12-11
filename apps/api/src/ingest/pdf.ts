/**
 * PDF text extraction (LUM-009). Page numbers are 1-based and match the source PDF.
 * Fails with a specific, user-readable IngestError for encrypted, corrupt, empty and
 * image-only (scanned) files; nothing partial is returned in those cases (decision D4: no OCR).
 */
import { buildLines } from './lines.js';
import { createTableAwareBuilder } from './tables.js';
import { MSG, readPdfPages, visibleChars, type PdfItem } from './pdf-items.js';
import { IngestError, type Block, type ParsedDocument, type Page } from './types.js';

/** A document averaging fewer visible characters per page than this has no usable text layer. */
const MIN_CHARS_PER_PAGE = 25;

export type PageBuilder = (items: PdfItem[], page: number, pageHeight: number) => Block[];

/** Default (009) page builder: one plain text block per page, lines joined with "\n". */
const textOnly: PageBuilder = (items) => {
  const text = buildLines(items)
    .map((l) => l.segments.map((s) => s.text).join(' '))
    .join('\n');
  return text ? [{ kind: 'text', text }] : [];
};

export interface ParsePdfOptions {
  /** Detect tables (LUM-010). Default true. When false every page is one plain text block. */
  tables?: boolean;
}

export async function parsePdf(data: Uint8Array, options: ParsePdfOptions = {}): Promise<ParsedDocument> {
  const buildBlocks: PageBuilder = options.tables === false ? textOnly : createTableAwareBuilder();
  const pages: Page[] = [];
  let totalChars = 0;
  let anyImages = false;
  let numPages = 0;
  for await (const raw of readPdfPages(data)) {
    numPages++;
    totalChars += visibleChars(raw.items);
    anyImages ||= raw.hasImages;
    pages.push({ page: raw.page, blocks: buildBlocks(raw.items, raw.page, raw.height) });
  }
  if (numPages === 0) throw new IngestError('empty', MSG.empty);
  if (totalChars === 0 && !anyImages) throw new IngestError('empty', MSG.empty);
  if (totalChars / numPages < MIN_CHARS_PER_PAGE) throw new IngestError('scanned', MSG.scanned);
  return { pages };
}
