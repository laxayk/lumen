export type Part = { v: string; hit?: boolean };

/** Marks the verified quote inside its passage. Falls back to showing the (server-verified) quote alone if it is not found verbatim in the passage. */
export function highlight(passage: string | undefined, quote: string): Part[] {
  if (!passage) return [{ v: quote, hit: true }];
  const i = passage.indexOf(quote);
  if (i < 0 || !quote) return [{ v: quote, hit: true }];
  const parts: Part[] = [];
  if (i > 0) parts.push({ v: passage.slice(0, i) });
  parts.push({ v: quote, hit: true });
  if (i + quote.length < passage.length) parts.push({ v: passage.slice(i + quote.length) });
  return parts;
}
