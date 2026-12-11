/**
 * PDF text extraction (LUM-009). Page numbers are 1-based and match the source PDF.
 * Fails with a specific, user-readable IngestError for encrypted, corrupt, empty and
 * image-only (scanned) files; nothing partial is returned in those cases (decision D4: no OCR).
 */
import { buildLines } from './lines.js';
import { createTableAwareBuilder } from './tables.js';
import { stripRunningLines } from './running-lines.js';
import { MSG, readPdfPages, visibleChars, type PdfItem, type RawPage } from './pdf-items.js';
import { IngestError, type Block, type ParsedDocument, type Page } from './types.js';

/** A document averaging fewer visible characters per page than this has no usable text layer. */
const MIN_CHARS_PER_PAGE = 25;
/** A page with fewer visible characters than this is recorded in `emptyPages`. */
const MIN_CHARS_ON_PAGE = 3;
/** Reject when more than this share of pages are image-only. */
const MAX_SCANNED_PAGE_SHARE = 0.2;
/** Rotated items dropped on a page before it is flagged low-confidence (ignores lone watermarks). */
const MIN_ROTATED_FLAG = 3;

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
  const emptyPages: number[] = [];
  const lowConfidencePages: number[] = [];
  let rotatedTotal = 0;
  let scannedPages = 0;
  const raws: RawPage[] = [];
  for await (const raw of readPdfPages(data)) raws.push(raw);
  stripRunningLines(raws);
  for (const raw of raws) {
    numPages++;
    totalChars += visibleChars(raw.items);
    anyImages ||= raw.hasImages;
    rotatedTotal += raw.rotatedDropped;
    if (raw.rotatedDropped >= MIN_ROTATED_FLAG) lowConfidencePages.push(raw.page);
    if (visibleChars(raw.items) < MIN_CHARS_ON_PAGE) {
      emptyPages.push(raw.page);
      if (raw.hasImages) scannedPages++;
    }
    pages.push({ page: raw.page, blocks: buildBlocks(raw.items, raw.page, raw.height) });
  }
  if (numPages === 0) throw new IngestError('empty', MSG.empty);
  if (totalChars === 0 && !anyImages && rotatedTotal > 0) {
    throw new IngestError('unsupported', "This PDF's text is rotated, which isn't supported yet.");
  }
  if (totalChars === 0 && !anyImages) throw new IngestError('empty', MSG.empty);
  if (totalChars / numPages < MIN_CHARS_PER_PAGE) {
    // Pages with no text at all (image-only) = scan. Pages that do carry a little text (slide
    // decks, posters) are not scans, so do not tell the user "scanned".
    if (emptyPages.length / numPages > 0.5) throw new IngestError('scanned', MSG.scanned);
    throw new IngestError(
      'empty',
      'This PDF has very little text (a few characters per page), so there is nothing useful to search. Slides or posters made mostly of images cannot be read yet.'
    );
  }
  // Mostly-text PDFs with a few scanned pages are accepted, but a document where more than
  // MAX_SCANNED_PAGE_SHARE of the pages are image-only would silently miss too much content.
  if (scannedPages / numPages > MAX_SCANNED_PAGE_SHARE) {
    throw new IngestError(
      'scanned',
      `${scannedPages} of ${numPages} pages have no text layer. Scanned PDFs aren't supported yet.`
    );
  }
  return {
    pages,
    ...(emptyPages.length ? { emptyPages } : {}),
    ...(lowConfidencePages.length ? { lowConfidencePages } : {})
  };
}
