/**
 * Shared intermediate structures for ingestion (LUM-009..012).
 *
 * Every parser (pdf, docx, txt, md) produces a `ParsedDocument`; the chunker consumes it and
 * produces `Chunk`s; the ingestion worker (LUM-014) embeds chunks and stores them.
 * Nothing here touches the database; field names map 1:1 onto the future chunks table:
 *   chunk.text -> text, chunk.page -> page, chunk.section -> section,
 *   chunk.kind -> kind, chunk.tokenCount -> token_count.
 */

export type BlockKind = 'text' | 'table';

export interface Block {
  kind: BlockKind;
  /**
   * 'text': paragraphs separated by "\n". Prose is not guaranteed to be one paragraph per line.
   * 'table': ONE ROW PER LINE, cells joined by " | ", in column order. If `header` is set,
   * the first line of `text` equals `header` (on continuation pages the header row is repeated
   * as the first line, so every page's table block is self-describing).
   */
  text: string;
  /** Nearest preceding heading (docx/md) or undefined (pdf has no reliable headings). */
  section?: string;
  /** Tables only: the header row, formatted like any other row ("A | B | C"). */
  header?: string;
  /** Tables only: true when this block continues a table that started on an earlier page. */
  continued?: boolean;
}

export interface Page {
  /** 1-based page number as shown to the user in citations. DOCX/TXT/MD use a single page 1. */
  page: number;
  blocks: Block[];
}

export interface ParsedDocument {
  pages: Page[];
  /**
   * 1-based pages that yielded no text (blank pages, or image-only pages inside an otherwise
   * text PDF). The UI should say "pages 1, 7 had no text". Absent/empty when every page had text.
   */
  emptyPages?: number[];
  /** 1-based pages whose text was partly dropped as unreliable (e.g. rotated text). */
  lowConfidencePages?: number[];
}

export interface Chunk {
  text: string;
  page: number;
  section?: string;
  kind: BlockKind;
  /** Tokens of `text` under the embedder's tokenizer (or the injected counter). */
  tokenCount: number;
}

export type IngestErrorCode = 'scanned' | 'encrypted' | 'corrupt' | 'empty' | 'bad_encoding' | 'unsupported';

/** A failure that is safe to show to the user verbatim (never contains document text). */
export class IngestError extends Error {
  constructor(
    public readonly code: IngestErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'IngestError';
  }
}
