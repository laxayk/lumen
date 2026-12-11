/** Reads an optional `number[]` field the API may or may not send yet (emptyPages, lowConfidencePages). */
export function pageList(source: unknown, key: string): number[] {
  if (typeof source !== 'object' || source === null) return [];
  const v = (source as Record<string, unknown>)[key];
  return Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n) && n > 0) : [];
}

const fmt = (pages: number[]) => {
  const shown = pages.slice(0, 6).join(', ');
  return pages.length > 6 ? `${shown} and ${pages.length - 6} more` : shown;
};

/** "Pages 1, 7 had no readable text." / "Page 3 may be unreliable (low-quality scan)." Null when nothing to warn about. */
export function pagesWarning(empty: number[], low: number[]): string | null {
  const parts: string[] = [];
  if (empty.length)
    parts.push(`${empty.length === 1 ? 'Page' : 'Pages'} ${fmt(empty)} had no readable text.`);
  if (low.length)
    parts.push(`${low.length === 1 ? 'Page' : 'Pages'} ${fmt(low)} may be unreliable (low-quality text).`);
  return parts.length ? parts.join(' ') : null;
}
