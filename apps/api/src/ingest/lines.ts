/**
 * Groups pdf.js text items into visual lines and horizontal segments.
 * A "segment" is a run of items separated only by word-sized gaps; a gap wider than
 * ~1.2 em starts a new segment (candidate table cell / column gutter).
 */
import type { PdfItem } from './pdf-items.js';

export interface Segment {
  x: number;
  xEnd: number;
  text: string;
}

export interface Line {
  y: number;
  height: number;
  segments: Segment[];
  /** The pdf.js items this line was built from (lets callers remove a whole line). */
  items: PdfItem[];
}

const CELL_GAP_EM = 1.2;

function median(nums: number[]): number {
  if (nums.length === 0) return 10;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 10;
}

export function buildLines(items: PdfItem[]): Line[] {
  if (items.length === 0) return [];
  const medH = median(items.map((i) => i.height).filter((h) => h > 0));
  const tol = Math.max(2, medH * 0.5);
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: PdfItem[][] = [];
  let anchorY = Number.NaN;
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.y - anchorY) <= tol) row.push(it);
    else {
      rows.push([it]);
      anchorY = it.y;
    }
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const h = Math.max(...row.map((i) => i.height), 1);
    const segments: Segment[] = [];
    let cur: Segment | undefined;
    let curText = '';
    for (const it of row) {
      const gap = cur ? it.x - cur.xEnd : 0;
      if (cur && gap <= CELL_GAP_EM * h) {
        // pdf.js often splits one word into several items; only add a space for real gaps.
        const needsSpace = gap > 0.15 * h && !curText.endsWith(' ') && !it.str.startsWith(' ');
        curText += (needsSpace ? ' ' : '') + it.str;
        cur.xEnd = Math.max(cur.xEnd, it.x + it.width);
      } else {
        if (cur) cur.text = curText.trim();
        cur = { x: it.x, xEnd: it.x + it.width, text: '' };
        curText = it.str;
        segments.push(cur);
      }
    }
    if (cur) cur.text = curText.trim();
    return {
      y: row[0]?.y ?? 0,
      height: h,
      segments: segments.filter((s) => s.text !== ''),
      items: row
    };
  });
}
