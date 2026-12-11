/**
 * Page-aware, table-safe chunker (LUM-012).
 *
 * - Chunks never cross a page (a citation needs exactly one page) or a section change.
 * - Prose: greedy packing of paragraphs/sentences up to `targetTokens`, with `overlapTokens`
 *   of trailing whole units repeated at the start of the next chunk.
 * - Tables: split by whole rows; the header row is repeated in every chunk. No overlap.
 * - `maxTokens` is a hard ceiling (embedding limit is 512 incl. the "passage: " prefix and
 *   special tokens, so the default leaves ~30 tokens of slack). Oversized units are split
 *   by sentence, then by word, then by character; an oversized table row is split as a last
 *   resort (header dropped for that piece) rather than truncated or dropped.
 * - Every chunk's `tokenCount` comes from the injected counter (default: estimateTokens).
 */
import { estimateTokens, MAX_CONTENT_TOKENS, type TokenCounter } from './tokens.js';
import type { Block, Chunk, ParsedDocument } from './types.js';

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
  maxTokens?: number;
  countTokens?: TokenCounter;
}

interface Resolved {
  target: number;
  overlap: number;
  max: number;
  count: TokenCounter;
}

interface Unit {
  text: string;
  /** Separator placed before this unit when it follows another in a chunk. */
  sep: string;
  tokens: number;
}

export function chunkDocument(doc: ParsedDocument, options: ChunkOptions = {}): Chunk[] {
  // Never above what the embedder can take once prefix + special tokens are added.
  const max = Math.min(options.maxTokens ?? 480, MAX_CONTENT_TOKENS);
  const target = Math.min(options.targetTokens ?? 400, max);
  const o: Resolved = {
    target,
    overlap: Math.min(options.overlapTokens ?? 50, Math.floor(target / 2)),
    max,
    count: options.countTokens ?? estimateTokens
  };
  if (o.target < 1 || o.max < 1) throw new Error('chunk sizes must be positive');

  const chunks: Chunk[] = [];
  for (const page of doc.pages) {
    // Merge consecutive text blocks of the same section so short paragraphs share a chunk.
    const runs: Block[] = [];
    for (const b of page.blocks) {
      const prev = runs[runs.length - 1];
      if (b.kind === 'text' && prev?.kind === 'text' && prev.section === b.section) {
        runs[runs.length - 1] = { ...prev, text: `${prev.text}\n${b.text}` };
      } else runs.push(b);
    }
    for (const b of runs) {
      const texts = b.kind === 'table' ? chunkTable(b, o) : chunkText(b.text, o);
      for (const text of texts) {
        chunks.push({
          text,
          page: page.page,
          ...(b.section !== undefined ? { section: b.section } : {}),
          kind: b.kind,
          tokenCount: o.count(text)
        });
      }
    }
  }
  return chunks;
}

// ---------- prose ----------

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?。！？])\s+/u).filter((s) => s.trim() !== '');
}

/** Split by words, then characters, so that every piece is <= max tokens. */
function splitHard(text: string, o: Resolved): string[] {
  const out: string[] = [];
  let cur = '';
  const push = () => {
    if (cur) out.push(cur);
    cur = '';
  };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const cand = cur ? `${cur} ${word}` : word;
    if (o.count(cand) <= o.max) {
      cur = cand;
      continue;
    }
    push();
    if (o.count(word) <= o.max) {
      cur = word;
      continue;
    }
    // a single "word" over the limit (e.g. base64): cut by characters
    let piece = '';
    for (const ch of word) {
      if (o.count(piece + ch) > o.max) {
        out.push(piece);
        piece = '';
      }
      piece += ch;
    }
    cur = piece;
  }
  push();
  return out;
}

function toUnits(text: string, o: Resolved): Unit[] {
  const units: Unit[] = [];
  for (const para of text.split('\n')) {
    if (para.trim() === '') continue;
    const sentences = o.count(para) <= o.target ? [para] : splitSentences(para);
    sentences.forEach((s, i) => {
      const pieces = o.count(s) <= o.max ? [s] : splitHard(s, o);
      pieces.forEach((p, k) => {
        units.push({ text: p, sep: i === 0 && k === 0 ? '\n' : ' ', tokens: o.count(p) });
      });
    });
  }
  return units;
}

function join(units: Unit[]): string {
  return units.map((u, i) => (i === 0 ? u.text : u.sep + u.text)).join('');
}

function chunkText(text: string, o: Resolved): string[] {
  const units = toUnits(text, o);
  const out: string[] = [];
  let cur: Unit[] = [];
  let curTokens = 0;
  // `fresh` = cur contains only overlap carried from the previous chunk
  let fresh = false;

  const flush = () => {
    if (cur.length && !fresh) out.push(join(cur));
    const carry: Unit[] = [];
    let t = 0;
    for (let i = cur.length - 1; i >= 0 && !fresh; i--) {
      const u = cur[i] as Unit;
      if (t + u.tokens > o.overlap) break;
      carry.unshift(u);
      t += u.tokens;
    }
    cur = carry;
    curTokens = 0;
    for (const u of cur) curTokens += u.tokens;
    fresh = cur.length > 0;
  };

  for (const u of units) {
    // +1 slack per join separator is ignored; the max-vs-target gap absorbs it.
    if (cur.length && curTokens + u.tokens > o.target) {
      flush();
      // overlap + unit must still fit; otherwise drop the overlap
      if (curTokens + u.tokens > o.max) {
        cur = [];
        curTokens = 0;
        fresh = false;
      }
    }
    cur.push(u);
    curTokens += u.tokens;
    fresh = false;
  }
  if (cur.length && !fresh) out.push(join(cur));

  // Final safety net: verify the real token count of the joined text.
  return out.flatMap((t) => (o.count(t) <= o.max ? [t] : splitHard(t, o)));
}

// ---------- tables ----------

function chunkTable(block: Block, o: Resolved): string[] {
  const lines = block.text.split('\n').filter((l) => l.trim() !== '');
  const header = block.header;
  const rows = header && lines[0] === header ? lines.slice(1) : lines;
  const headerTokens = header ? o.count(header) + 1 : 0;
  const out: string[] = [];
  let cur: string[] = [];
  let curTokens = headerTokens;

  const flush = () => {
    if (cur.length) out.push(header ? [header, ...cur].join('\n') : cur.join('\n'));
    cur = [];
    curTokens = headerTokens;
  };

  for (const row of rows) {
    const t = o.count(row) + 1;
    if (headerTokens + t > o.max) {
      // Row cannot fit with the header: emit it alone, split by words only if still too big.
      flush();
      if (t - 1 <= o.max) out.push(row);
      else out.push(...splitHard(row, o));
      continue;
    }
    if (cur.length && curTokens + t > o.target) flush();
    cur.push(row);
    curTokens += t;
  }
  flush();
  return out;
}
