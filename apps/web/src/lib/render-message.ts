// Turns an answer's plain-text content into a small block tree for React to render as TEXT.
// Nothing here produces HTML: React escapes every string, so `<script>` in a model answer shows literally.

export type Inline = { t: 'text'; v: string } | { t: 'b'; v: string } | { t: 'cite'; n: number };
export type Block =
  | { t: 'p'; inline: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; align: ('left' | 'right')[] };

/** Splits `**bold**` and `[n]` citation markers. Markers without a matching citation stay as text. */
export function parseInline(text: string, citationNs: ReadonlySet<number>): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|\[(\d{1,3})\]/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[2] !== undefined && !citationNs.has(Number(m[2]))) continue;
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
    else out.push({ t: 'cite', n: Number(m[2]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const isTableLine = (line: string) => line.includes('|');
const isNumeric = (s: string) => /^[~≈+\-−]?[$€£¥]?\s?[\d.,]+\s?[%kKmMbB]*$/.test(s);

export function parseMessage(content: string, citationNs: ReadonlySet<number>): Block[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i++;
      continue;
    }
    // pipe table: header row, separator row, body rows
    if (isTableLine(line) && isSeparator(lines[i + 1] ?? '')) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').trim() && isTableLine(lines[i] ?? '')) {
        rows.push(splitRow(lines[i] ?? ''));
        i++;
      }
      const align = head.map((_, c) =>
        rows.length && rows.every((r) => isNumeric(r[c] ?? '')) ? 'right' : 'left'
      );
      blocks.push({
        t: 'table',
        head: head.map((h) => parseInline(h, citationNs)),
        rows: rows.map((r) => head.map((_, c) => parseInline(r[c] ?? '', citationNs))),
        align
      });
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i] ?? '')) {
        items.push(parseInline((lines[i] ?? '').replace(/^\s*[-*•]\s+/, ''), citationNs));
        i++;
      }
      blocks.push({ t: 'ul', items });
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? '').trim() &&
      !/^\s*[-*•]\s+/.test(lines[i] ?? '') &&
      !(isTableLine(lines[i] ?? '') && isSeparator(lines[i + 1] ?? ''))
    ) {
      para.push((lines[i] ?? '').trim());
      i++;
    }
    blocks.push({ t: 'p', inline: parseInline(para.join(' '), citationNs) });
  }
  return blocks;
}
