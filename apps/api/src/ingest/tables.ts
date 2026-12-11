/**
 * Table-aware page building for PDFs (LUM-010).
 *
 * Heuristic, no ML. Pipeline per page:
 *   1. pdf.js items -> visual lines -> horizontal segments (lines.ts).
 *   2. A line is "tabular" when it has >= 2 segments that are short (avg <= 28 chars, none
 *      with 5+ words in every cell). That is what separates tables from two-column prose,
 *      whose segments are long sentences.
 *   3. Runs of tabular lines (>= 3 rows; short single-cell lines allowed inside) form a table.
 *      Big vertical gaps split runs.
 *   4. Column bands = union of x-intervals of the rows with the most cells. Intervals (not
 *      left edges) are used so right-aligned numeric columns land in the right band.
 *   5. Rows are emitted one per line as "cell | cell | cell"; the first row is the header
 *      unless it contains numbers.
 *   6. Multi-page: a table that reaches the bottom of a page and is followed by a table with
 *      the same column count at the top of the next page is marked `continued`, and the header
 *      row is carried over (re-inserted if the PDF did not repeat it).
 *
 * KNOWN LIMITS (copy into README):
 *   - Only tables with whitespace-separated columns are found. Ruled/graphical tables whose text
 *     is positioned the same way work; tables drawn as images do not.
 *   - Merged/spanning cells: the spanning text is placed in the first column it covers and the
 *     other cells of that row are empty. Multi-line cells are split into several rows.
 *   - Rotated tables and tables inside multi-column page layouts are not detected.
 *   - Tables with long prose cells (avg > 28 chars per cell) are treated as text.
 *   - Two-column prose is read left column first, then right (gutter detection needs >= 6 lines).
 *   - A table that continues across pages is only linked when it is the last block of one page
 *     and the first block of the next, with equal column count.
 */
import { buildLines, type Line } from './lines.js';
import type { PdfItem } from './pdf-items.js';
import type { Block } from './types.js';

const MAX_AVG_CELL_CHARS = 28;
const MIN_TABLE_ROWS = 3;
const NUMERIC = /^[(\-−–+$€£¥]?\s*\d[\d,.\s]*[)%]?\s*[A-Za-z%$€£]{0,3}$/;

const isNumeric = (s: string) => NUMERIC.test(s.trim());
/** Years (2023, 2021/22), fiscal years (FY23) and quarters/halves (Q1, H2) label columns; they are not data. */
const PERIOD = /^((19|20)\d{2}([/-](\d{2}|\d{4}))?|FY\s?'?\d{2,4}|Q[1-4]|H[12])$/i;
const isPeriodLabel = (s: string) => PERIOD.test(s.trim());
/** A cell that is a data value: numeric and not a period label. */
const isDataNumber = (s: string) => isNumeric(s) && !isPeriodLabel(s);
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

function isTabularLine(l: Line): boolean {
  if (l.segments.length < 2) return false;
  const avg = l.segments.reduce((n, s) => n + s.text.length, 0) / l.segments.length;
  if (avg > MAX_AVG_CELL_CHARS) return false;
  if (l.segments.every((s) => words(s.text) >= 5)) return false;
  return true;
}

interface Band {
  x0: number;
  x1: number;
}

function buildBands(rows: Line[]): Band[] {
  const maxCells = Math.max(...rows.map((r) => r.segments.length));
  const dominant = rows.filter((r) => r.segments.length === maxCells);
  const iv = dominant
    .flatMap((r) => r.segments.map((s) => ({ x0: s.x, x1: s.xEnd })))
    .sort((a, b) => a.x0 - b.x0);
  const bands: Band[] = [];
  for (const i of iv) {
    const last = bands[bands.length - 1];
    if (last && i.x0 <= last.x1) last.x1 = Math.max(last.x1, i.x1);
    else bands.push({ ...i });
  }
  return bands;
}

function overlap(a: Band, b: Band): number {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
}

function rowToCells(row: Line, bands: Band[]): string[] {
  const cells: string[] = bands.map(() => '');
  for (const seg of row.segments) {
    let best = 0;
    let bestOv = -1;
    bands.forEach((b, i) => {
      const o = overlap({ x0: seg.x, x1: seg.xEnd }, b);
      if (o > bestOv) {
        bestOv = o;
        best = i;
      }
    });
    if (bestOv <= 0) {
      // between bands: nearest by left edge
      best = bands.reduce(
        (bi, b, i) => (Math.abs(b.x0 - seg.x) < Math.abs((bands[bi]?.x0 ?? 0) - seg.x) ? i : bi),
        0
      );
    }
    cells[best] = cells[best] ? `${cells[best]} ${seg.text}` : seg.text;
  }
  return cells;
}

const formatRow = (cells: string[]) => cells.map((c) => c.trim()).join(' | ');

/** Key/value forms ("Name: | John | Date: | 2023") are not tables. */
function looksLikeForm(rows: string[][]): boolean {
  const withLabel = rows.filter((r) => r.some((c) => c.trim().endsWith(':'))).length;
  return withLabel >= rows.length * 0.5;
}

/** Table-of-contents lines ("1. Introduction | 3", "Appendix A ..... 12") are not tables. */
function looksLikeToc(rows: string[][]): boolean {
  const toc = rows.filter((r) => {
    const cells = r.map((c) => c.trim()).filter(Boolean);
    if (cells.length !== 2) return false;
    const [title = '', page = ''] = cells;
    return (
      /^\d{1,4}$/.test(page) &&
      (/^(\d+(\.\d+)*\.?|[IVXLC]+\.|Chapter|Section|Appendix|Part)\b/i.test(title) || /\.{4,}/.test(title))
    );
  }).length;
  return toc >= rows.length * 0.6;
}

interface Run {
  start: number;
  end: number; // exclusive
}

function findRuns(lines: Line[]): Run[] {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) gaps.push((lines[i - 1]?.y ?? 0) - (lines[i]?.y ?? 0));
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const medGap = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 12;

  const runs: Run[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!isTabularLine(lines[i] as Line)) {
      i++;
      continue;
    }
    let j = i + 1;
    let lastTab = i;
    while (j < lines.length) {
      const l = lines[j] as Line;
      const gap = (lines[j - 1]?.y ?? 0) - l.y;
      if (gap > medGap * 2.2 && gap > l.height * 3) break;
      if (isTabularLine(l)) lastTab = j;
      else if (!(l.segments.length === 1 && (l.segments[0]?.text.length ?? 99) <= 30)) break;
      j++;
    }
    runs.push({ start: i, end: lastTab + 1 });
    i = lastTab + 1;
  }
  return runs;
}

/** Reads prose in column order when a clear two-column gutter exists; else line order. */
function proseToText(lines: Line[]): string {
  const two = lines.filter((l) => l.segments.length === 2);
  if (lines.length >= 6 && two.length >= 6 && two.length >= lines.length * 0.6) {
    const gutter = Math.min(...two.map((l) => l.segments[1]?.x ?? Infinity));
    const leftMax = Math.max(...two.map((l) => l.segments[0]?.xEnd ?? 0));
    if (leftMax < gutter) {
      const left: string[] = [];
      const right: string[] = [];
      for (const l of lines) {
        const lt = l.segments.filter((s) => s.x < gutter).map((s) => s.text);
        const rt = l.segments.filter((s) => s.x >= gutter).map((s) => s.text);
        if (lt.length) left.push(lt.join(' '));
        if (rt.length) right.push(rt.join(' '));
      }
      return [...left, ...right].join('\n');
    }
  }
  return lines.map((l) => l.segments.map((s) => s.text).join(' ')).join('\n');
}

interface Carry {
  header?: string;
  columns: number;
}

/** Stateful (carries table context across pages); create one per document. */
export function createTableAwareBuilder() {
  let carry: Carry | undefined;

  return function build(items: PdfItem[], _page: number, pageHeight: number): Block[] {
    const lines = buildLines(items);
    if (lines.length === 0) {
      carry = undefined;
      return [];
    }
    const blocks: Block[] = [];
    const runs = findRuns(lines);
    let cursor = 0;
    let lastTableEndedAtPageBottom: Carry | undefined;

    runs.forEach((run, ri) => {
      const rows = lines.slice(run.start, run.end);
      const tabularCount = rows.filter(isTabularLine).length;
      const first = ri === 0;
      const bands = buildBands(rows.filter(isTabularLine));
      const linesBefore = run.start;
      const continuing =
        first &&
        carry !== undefined &&
        carry.columns === bands.length &&
        linesBefore <= 2 &&
        (lines[0]?.y ?? 0) > pageHeight * 0.5;
      if (tabularCount < MIN_TABLE_ROWS && !continuing) return; // stays prose
      if (!continuing) {
        const probe = rows.map((r) => rowToCells(r, bands));
        if (looksLikeForm(probe) || looksLikeToc(probe)) return; // forms and TOCs stay prose
      }

      if (run.start > cursor) {
        blocks.push({ kind: 'text', text: proseToText(lines.slice(cursor, run.start)) });
      }
      cursor = run.end;

      const cellRows = rows.map((r) => rowToCells(r, bands));
      const formatted = cellRows.map(formatRow);
      let header: string | undefined;
      let body = formatted;
      if (continuing && carry) {
        header = carry.header;
        // drop a repeated header row
        if (header && formatted[0] === header) body = formatted.slice(1);
      } else if (!(cellRows[0] ?? []).some(isDataNumber)) {
        header = formatted[0];
      }
      const textLines = header && !(body[0] === header) ? [header, ...body] : body;
      blocks.push({
        kind: 'table',
        text: textLines.join('\n'),
        ...(header ? { header } : {}),
        ...(continuing ? { continued: true } : {})
      });

      // Does this table run to the bottom of the page (only footer-like lines follow)?
      const after = lines.slice(run.end);
      const reachesBottom =
        ri === runs.length - 1 &&
        (rows[rows.length - 1]?.y ?? pageHeight) < pageHeight * 0.25 &&
        after.length <= 2 &&
        after.every((l) => l.segments.length === 1 && (l.segments[0]?.text.length ?? 99) <= 30);
      if (reachesBottom) lastTableEndedAtPageBottom = { header, columns: bands.length };
    });

    if (cursor < lines.length) {
      const rest = lines.slice(cursor);
      blocks.push({ kind: 'text', text: proseToText(rest) });
    }
    carry = lastTableEndedAtPageBottom;
    return blocks.filter((b) => b.text.trim() !== '');
  };
}
