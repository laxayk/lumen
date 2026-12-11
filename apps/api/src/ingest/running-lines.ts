/**
 * Detects running headers and footers ("ACME Corp Confidential", "Page 3 of 9") so they do not
 * become noise chunks or split tables.
 *
 * A line is dropped when, after replacing digits with "#", the same text sits at the same
 * height in the top or bottom 12% of at least 3 pages. Safeguards: lines with 3+ cells are never
 * dropped (repeated table header rows), and a page is never emptied by the removal.
 */
import { buildLines } from './lines.js';
import type { RawPage } from './pdf-items.js';

const ZONE = 0.12;
const MIN_PAGES = 3;
const MASK_DIGITS_MAX_CHARS = 25;

const norm = (s: string) => s.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();

export function stripRunningLines(pages: RawPage[]): void {
  if (pages.length < MIN_PAGES) return;
  const counts = new Map<string, Set<number>>();
  // Digits are masked only on short lines ("Page 3 of 9"); long lines must match exactly so real
  // per-page sentences that differ by a number are never mistaken for a running header.
  const keyOf = (text: string, y: number) =>
    `${text.length <= MASK_DIGITS_MAX_CHARS ? norm(text) : text.trim().toLowerCase()}@${Math.round(y / 4)}`;
  const candidates = pages.map((p) =>
    buildLines(p.items)
      .filter((l) => l.segments.length <= 2 && (l.y > p.height * (1 - ZONE) || l.y < p.height * ZONE))
      .map((l) => ({ line: l, key: keyOf(l.segments.map((s) => s.text).join(' '), l.y) }))
  );
  candidates.forEach((cs, i) => {
    for (const { key } of cs) {
      const set = counts.get(key) ?? new Set<number>();
      set.add(i);
      counts.set(key, set);
    }
  });
  pages.forEach((p, i) => {
    const drop = new Set<unknown>();
    for (const { line, key } of candidates[i] ?? []) {
      if ((counts.get(key)?.size ?? 0) >= MIN_PAGES) for (const it of line.items) drop.add(it);
    }
    if (drop.size === 0 || drop.size >= p.items.length) return; // never empty a page
    p.items = p.items.filter((it) => !drop.has(it));
  });
}
