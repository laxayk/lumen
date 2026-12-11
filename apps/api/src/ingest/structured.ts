/**
 * Shared builder for non-PDF parsers (docx, txt, md): everything lands on a single logical
 * page 1; headings become `section` labels; tables become kind='table' blocks with a header.
 */
import { IngestError, type Block, type ParsedDocument } from './types.js';

const NUMERIC = /^[(\-+$€£¥]?\s*\d[\d,.\s]*[)%]?\s*[A-Za-z%$€£]{0,3}$/;

export function normalizeWhitespace(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class StructuredBuilder {
  private blocks: Block[] = [];
  private section: string | undefined;
  private para: string[] = [];

  heading(text: string): void {
    this.flush();
    const t = normalizeWhitespace(text);
    if (!t) return;
    this.section = t;
    this.para.push(t); // heading text stays in the chunk text too, it helps retrieval
  }

  paragraph(text: string): void {
    const t = normalizeWhitespace(text);
    if (t) this.para.push(t);
  }

  table(rows: string[][]): void {
    this.flush();
    const lines = rows
      .map((r) => r.map((c) => normalizeWhitespace(c).replace(/\n/g, ' ').replace(/\|/g, '/')))
      .filter((r) => r.some((c) => c !== ''))
      .map((r) => r.join(' | '));
    if (lines.length === 0) return;
    const firstCells = lines[0]?.split(' | ') ?? [];
    const header = firstCells.some((c) => NUMERIC.test(c)) ? undefined : lines[0];
    this.blocks.push({
      kind: 'table',
      text: lines.join('\n'),
      ...(this.section !== undefined ? { section: this.section } : {}),
      ...(header !== undefined ? { header } : {})
    });
  }

  private flush(): void {
    if (this.para.length) {
      this.blocks.push({
        kind: 'text',
        text: this.para.join('\n'),
        ...(this.section !== undefined ? { section: this.section } : {})
      });
      this.para = [];
    }
  }

  build(): ParsedDocument {
    this.flush();
    if (this.blocks.length === 0) throw new IngestError('empty', 'This document has no readable text.');
    return { pages: [{ page: 1, blocks: this.blocks }] };
  }
}
