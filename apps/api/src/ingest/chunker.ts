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
import { IngestError, type Block, type Chunk, type ParsedDocument } from './types.js';

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
  maxTokens?: number;
  countTokens?: TokenCounter;
  /** Text chunks below this many tokens are merged into the following chunk of the page. Default 30. */
  minChunkTokens?: number;
}

interface Resolved {
  target: number;
  overlap: number;
  max: number;
  count: TokenCounter;
  minChunk: number;
}

interface Unit {
  text: string;
  /** Separator placed before this unit when it follows another in a chunk. */
  sep: string;
  tokens: number;
}

/** Documents with more text than this are rejected (a 10 MB file of plain text is ~10M chars). */
export const MAX_DOCUMENT_CHARS = 3_000_000;
/** The async variant yields to the event loop after this many chunks. */
const YIELD_EVERY_CHUNKS = 25;

export function chunkDocument(doc: ParsedDocument, options: ChunkOptions = {}): Chunk[] {
  return Array.from(chunkIter(doc, options));
}

/**
 * Same result as `chunkDocument`, but yields to the event loop every few chunks so a large
 * document cannot block other requests. The ingestion worker should use this one.
 */
export async function chunkDocumentAsync(doc: ParsedDocument, options: ChunkOptions = {}): Promise<Chunk[]> {
  const out: Chunk[] = [];
  for (const c of chunkIter(doc, options)) {
    out.push(c);
    if (out.length % YIELD_EVERY_CHUNKS === 0) await new Promise<void>((r) => setImmediate(r));
  }
  return out;
}

function* chunkIter(doc: ParsedDocument, options: ChunkOptions): Generator<Chunk, void, void> {
  let totalChars = 0;
  for (const p of doc.pages) for (const b of p.blocks) totalChars += b.text.length;
  if (totalChars > MAX_DOCUMENT_CHARS) {
    throw new IngestError(
      'unsupported',
      `This document has too much text to index (over ${MAX_DOCUMENT_CHARS / 1_000_000} million characters). Split it into smaller files.`
    );
  }
  // Never above what the embedder can take once prefix + special tokens are added.
  const max = Math.min(options.maxTokens ?? 480, MAX_CONTENT_TOKENS);
  const target = Math.min(options.targetTokens ?? 400, max);
  const o: Resolved = {
    target,
    overlap: Math.min(options.overlapTokens ?? 50, Math.floor(target / 2)),
    max,
    count: options.countTokens ?? estimateTokens,
    minChunk: options.minChunkTokens ?? 30
  };
  if (o.target < 1 || o.max < 1) throw new Error('chunk sizes must be positive');

  for (const page of doc.pages) {
    // Merge consecutive text blocks of the same section so short paragraphs share a chunk.
    const runs: Block[] = [];
    for (const b of page.blocks) {
      const prev = runs[runs.length - 1];
      if (b.kind === 'text' && prev?.kind === 'text' && prev.section === b.section) {
        runs[runs.length - 1] = { ...prev, text: `${prev.text}\n${b.text}` };
      } else runs.push(b);
    }
    // A short heading/caption line right before a table ("Quarterly detail (Europe)") is
    // repeated at the top of every chunk of that table so the rows are not orphaned from it.
    const captions: (string | undefined)[] = runs.map((b, i) =>
      b.kind === 'table' && runs[i - 1]?.kind === 'text' ? captionOf(runs[i - 1]?.text ?? '') : undefined
    );
    const absorbed = runs.map((b, i) => {
      const next = captions[i + 1];
      return (
        b.kind === 'text' && next !== undefined && b.text.split('\n').filter((l) => l.trim()).length === 1
      );
    });
    const pageChunks: Chunk[] = [];
    runs.forEach((b, i) => {
      if (absorbed[i]) return; // the whole block was just the caption
      const texts = b.kind === 'table' ? chunkTable(b, o, captions[i]) : chunkText(b.text, o);
      for (const text of texts) {
        pageChunks.push({
          text,
          page: page.page,
          ...(b.section !== undefined ? { section: b.section } : {}),
          kind: b.kind,
          tokenCount: o.count(text)
        });
      }
    });
    yield* mergeTiny(pageChunks, o);
  }
}

/** Last line of a text block if it looks like a caption/heading (short, not a sentence). */
function captionOf(text: string): string | undefined {
  const last = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
  if (!last || last.length > 100) return undefined;
  if (/[.!?;,]$/.test(last) && !/^(table|figure|exhibit|schedule|chart)\b/i.test(last)) return undefined;
  return last;
}

/** Merges chunks smaller than `minChunk` tokens into their neighbour on the same page. */
function mergeTiny(chunks: Chunk[], o: Resolved): Chunk[] {
  const out: Chunk[] = [];
  let carry: Chunk | undefined;
  const join2 = (a: Chunk, b: Chunk): Chunk | undefined => {
    // never blend two different sections (a section-less tiny chunk may join any)
    if (a.section !== undefined && a.section !== b.section) return undefined;
    const text = `${a.text}\n${b.text}`;
    const tokens = o.count(text);
    if (tokens > o.max) return undefined;
    const section = b.section ?? a.section;
    return {
      text,
      page: b.page,
      ...(section !== undefined ? { section } : {}),
      kind: b.kind,
      tokenCount: tokens
    };
  };
  for (const c of chunks) {
    let cur = c;
    if (carry) {
      // tiny prose joins the next PROSE chunk only; tables get captions through captionOf()
      const merged = cur.kind === 'text' ? join2(carry, cur) : undefined;
      if (merged) cur = merged;
      else out.push(carry);
      carry = undefined;
    }
    if (cur.kind === 'text' && cur.tokenCount < o.minChunk) carry = cur;
    else out.push(cur);
  }
  if (carry) {
    const prev = out[out.length - 1];
    const merged = prev && prev.kind === 'text' ? join2(prev, carry) : undefined;
    if (merged) out[out.length - 1] = merged;
    else out.push(carry);
  }
  return out;
}

// ---------- prose ----------

function splitSentences(text: string): string[] {
  // CJK sentence enders are followed by no whitespace, Latin ones by whitespace.
  return text.split(/(?<=[。！？])|(?<=[.!?])\s+/u).filter((s) => s.trim() !== '');
}

/**
 * Splits text that has no usable sentence breaks (CJK without punctuation, base64, minified
 * code) into pieces of at most `max` tokens. Works in bounded windows and counts each window
 * once or twice (the window size is learned from the previous window), so cost is linear in the
 * text length: re-counting a growing string per word or character is quadratic and used to block
 * the event loop for tens of seconds on a few hundred KB. Cuts prefer a whitespace boundary.
 */
function splitHard(text: string, o: Resolved): string[] {
  const out: string[] = [];
  const sample = text.slice(0, 2000);
  let charsPerToken = Math.max(0.5, sample.length / Math.max(1, o.count(sample)));
  let pos = 0;
  while (pos < text.length) {
    let len = Math.max(1, Math.min(text.length - pos, Math.floor(charsPerToken * o.max * 0.9)));
    let n = Infinity;
    for (let tries = 0; tries < 12; tries++) {
      n = o.count(text.slice(pos, pos + len));
      if (n <= o.max || len <= 1) break;
      len = Math.max(1, Math.floor((len * o.max) / n) - 1);
    }
    // never cut a surrogate pair in half
    const cut = text.charCodeAt(pos + len);
    if (len > 1 && cut >= 0xdc00 && cut <= 0xdfff) len--;
    let piece = text.slice(pos, pos + len);
    if (pos + len < text.length) {
      const ws = piece.search(/\s\S*$/);
      if (ws > len * 0.6) {
        piece = piece.slice(0, ws);
        len = ws;
      }
    }
    if (piece.trim() !== '') out.push(piece.trim());
    charsPerToken = Math.max(0.5, len / Math.max(1, Number.isFinite(n) ? n : o.max));
    pos += len;
    while (pos < text.length && /\s/.test(text.charAt(pos))) pos++;
  }
  return out;
}

function toUnits(text: string, o: Resolved): Unit[] {
  const units: Unit[] = [];
  for (const para of text.split('\n')) {
    if (para.trim() === '') continue;
    // a token is rarely longer than ~20 characters: skip counting obviously huge paragraphs
    const small = para.length <= o.target * 20 && o.count(para) <= o.target;
    const sentences = small ? [para] : splitSentences(para);
    sentences.forEach((s, i) => {
      // (also avoids handing the tokenizer a huge string: it overflows the stack past ~100 KB)
      const pieces = s.length <= o.max * 20 && o.count(s) <= o.max ? [s] : splitHard(s, o);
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

function chunkTable(block: Block, o: Resolved, caption?: string): string[] {
  const lines = block.text.split('\n').filter((l) => l.trim() !== '');
  const header = block.header;
  const rows = header && lines[0] === header ? lines.slice(1) : lines;
  const lead = [caption, header].filter((x): x is string => !!x);
  const headerTokens = lead.length ? o.count(lead.join('\n')) + 1 : 0;
  const out: string[] = [];
  let cur: string[] = [];
  let curTokens = headerTokens;

  const flush = () => {
    if (cur.length) out.push([...lead, ...cur].join('\n'));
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
