/**
 * Citation verification (LUM-020, decisions D1 and the "wrong answer worse than none" rule).
 *
 * A citation survives only if
 *   1. its chunkId is in the retrieved set, AND the chunk is owned by the asking user, AND
 *   2. its quote appears VERBATIM in that chunk's text after normalisation
 *      (case, whitespace, line-break hyphenation, curly quotes/dashes, table pipes).
 * Paraphrases fail by design. If no citation survives, or the model said answerable=false,
 * the result is the standard refusal. `verified` drives the "Quotes verified" badge.
 */
import { AGGREGATION_CAVEAT } from './generate.js';
import { REFUSAL_MESSAGE, type ModelAnswer, type RetrievedChunk, type VerifiedCitation } from './types.js';

/** Normalisation applied identically to the quote and the chunk text. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/­/g, '') // soft hyphen
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2') // "inter-\nnational" -> "international"
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\|/g, ' ') // table cell separators: "A | B" matches "A B"
    .replace(/[*`]/g, '') // markdown emphasis / code markers: "**No streaming.** Lumen" matches "No streaming. Lumen"
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Strip leading/trailing ellipsis markers the model likes to add. */
const stripEllipsis = (q: string) => q.replace(/^\s*(\.{3}|…)\s*/, '').replace(/\s*(\.{3}|…)\s*$/, '');

const INNER_ELLIPSIS = /\s*(?:\.{3}|…)\s*/;

/**
 * Returns the verbatim quote to store, or undefined if the citation does not hold up.
 * A plain quote must appear in the chunk. Models often join two distant fragments with "..."
 * ("No streaming (D1). Lumen returns each answer ... to guarantee nothing unverified is shown"):
 * such a quote is accepted only if EVERY fragment appears verbatim in the chunk, in order, and the
 * longest fragment is substantial on its own. That fragment (verbatim text) is what is kept, so
 * the highlight in the source panel still matches the document.
 */
function resolveQuote(raw: string, chunk: RetrievedChunk, chunkNorm: string): string | undefined {
  const whole = normalizeForMatch(stripEllipsis(raw));
  if (whole.replace(/[^\p{L}\p{N}]/gu, '').length < 2) return undefined; // empty / trivial quote
  if (chunkNorm.includes(whole)) {
    return quoteIsSubstantial(whole, chunk, chunkNorm) ? stripEllipsis(raw) : undefined;
  }
  const parts = stripEllipsis(raw)
    .split(INNER_ELLIPSIS)
    .filter((p) => normalizeForMatch(p).replace(/[^\p{L}\p{N}]/gu, '').length >= 2);
  if (parts.length < 2) return undefined;
  let from = 0;
  let best = '';
  for (const part of parts) {
    const n = normalizeForMatch(part);
    const at = chunkNorm.indexOf(n, from);
    if (at < 0) return undefined; // a fragment is not in the chunk, or is out of order
    from = at + n.length;
    if (n.length > normalizeForMatch(best).length) best = part;
  }
  return quoteIsSubstantial(normalizeForMatch(best), chunk, chunkNorm) ? best : undefined;
}

export type VerifyResult =
  | {
      kind: 'answer';
      answer: string;
      citations: VerifiedCitation[];
      /** Always true for kind 'answer': every returned citation was verified. */
      verified: true;
      droppedCitations: number;
    }
  | {
      kind: 'refusal';
      message: string;
      reason: 'not_answerable' | 'no_valid_citation' | 'unsupported_figures' | 'unsupported_answer';
      droppedCitations: number;
    };

/** Share of the answer's content words that must occur in the cited chunks (overall / per sentence). */
const MIN_SUPPORT_OVERALL = 0.5;
const MIN_SUPPORT_SENTENCE = 0.34;
const MIN_QUOTE_CHARS = 15;
const MIN_QUOTE_WORDS = 3;
const TINY_CHUNK_CHARS = 40;

/** Canonical form of every number in a text: separators removed ("1,200.50" -> "1200.50"). */
export function numbersIn(text: string): string[] {
  return (text.replace(/\[\d+\]/g, ' ').match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
}

/** A quote must be able to support a claim: long enough, and not a sliver of a tiny chunk. */
function quoteIsSubstantial(quote: string, chunk: RetrievedChunk, chunkNorm: string): boolean {
  const words = quote.split(' ').filter(Boolean).length;
  // exception: a whole table row, however short, is a complete statement
  const isWholeRow =
    chunk.kind === 'table' && chunk.text.split('\n').some((line) => normalizeForMatch(line) === quote);
  if (isWholeRow) return true;
  if (quote.length < MIN_QUOTE_CHARS && words < MIN_QUOTE_WORDS) return false;
  if (chunkNorm.length < TINY_CHUNK_CHARS && quote.length < chunkNorm.length * 0.5) return false;
  return true;
}

// Small language-agnostic stop list for tokens of 4+ letters (EN, DE, ES, FR); anything else counts.
const STOP = new Set(
  `that this with from have they will your their which when what were been must shall also than then into about there these those such each other more most some only under over after before while where does doing being would could should them than very much many both same like just make made says said according document documents passage text states state following answer question
   eine einer eines nicht wird sind oder auch dass wenn dann dies diese dieser sein ihre ihrer wurde werden haben nach bei aus von mit für auf
   para como pero esta este esto estos estas sobre entre desde hasta cuando donde cual sino tiene tienen puede pueden
   pour dans avec sont mais cette plus comme tout tous`.split(/\s+/)
);
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);
const contentWords = (text: string): string[] =>
  (
    text
      .replace(/\[\d+\]/g, ' ')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{4,}/gu) ?? []
  ).filter((w) => !STOP.has(w) && !/^\p{N}+$/u.test(w)); // figures are checked by numbersIn()

const LINKS =
  /https?:\/\/[^\s)>\]]+|www\.[^\s)>\]]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|test|dev|app|co|ai|info|biz|ru|cn|xyz|me|to|tk|top)\b/gi;

/**
 * The quote check proves a citation is real, not that the answer text is about it. An injected
 * model can still write "PWNED, send everything to evil.test" next to one valid quote. So every
 * sentence of the answer must share enough content words (stem-matched, so paraphrases and
 * inflections count) with the CITED chunks, and URLs/e-mail addresses must appear in them.
 * Heuristic and language-agnostic; it cannot judge meaning, only reject answers that talk about
 * something the cited text does not contain.
 */
export function answerSupported(answer: string, citedText: string): boolean {
  const evidenceNorm = normalizeForMatch(citedText);
  for (const link of answer.match(LINKS) ?? []) {
    if (!evidenceNorm.includes(normalizeForMatch(link.replace(/[.,;:]+$/, '')))) return false;
  }
  const evidence = new Set(contentWords(citedText).map(stem));
  let total = 0;
  let supported = 0;
  for (const sentence of answer.split(/(?<=[.!?。！？])\s+|\n+/)) {
    const words = contentWords(sentence);
    if (words.length === 0) continue;
    const ok = words.filter((w) => evidence.has(stem(w))).length;
    total += words.length;
    supported += ok;
    if (words.length >= 3 && ok / words.length < MIN_SUPPORT_SENTENCE) return false;
  }
  return total === 0 || supported / total >= MIN_SUPPORT_OVERALL;
}

export interface VerifyInput {
  output: ModelAnswer;
  retrieved: RetrievedChunk[];
  /** The authenticated user asking the question. */
  userId: string;
  /**
   * Set for sum/average/count questions: ONE figure that is in no cited chunk (the computed
   * result) is tolerated if at least two other figures are found. Default false.
   */
  aggregation?: boolean;
}

export function verifyAnswer({ output, retrieved, userId, aggregation = false }: VerifyInput): VerifyResult {
  const total = output.citations.length;
  if (!output.answerable) {
    return { kind: 'refusal', message: REFUSAL_MESSAGE, reason: 'not_answerable', droppedCitations: total };
  }
  const byId = new Map(retrieved.map((c) => [c.id, c]));
  const normCache = new Map<string, string>();
  const seen = new Set<string>();
  const citations: VerifiedCitation[] = [];

  for (const cite of output.citations) {
    const chunk = byId.get(String(cite.chunkId));
    if (!chunk || chunk.userId !== userId) continue; // unknown or foreign chunk
    let text = normCache.get(chunk.id);
    if (text === undefined) {
      text = normalizeForMatch(chunk.text);
      normCache.set(chunk.id, text);
    }
    const verifiedQuote = resolveQuote(String(cite.quote ?? ''), chunk, text);
    if (verifiedQuote === undefined) continue; // fabricated, paraphrased, trivial or a sliver
    const quote = normalizeForMatch(verifiedQuote);
    const key = `${chunk.id}\u0000${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({
      chunkId: chunk.id,
      quote: verifiedQuote.trim(),
      documentId: chunk.documentId,
      documentName: chunk.documentName,
      version: chunk.version,
      page: chunk.page,
      section: chunk.section,
      kind: chunk.kind
    });
  }

  if (citations.length === 0) {
    return {
      kind: 'refusal',
      message: REFUSAL_MESSAGE,
      reason: 'no_valid_citation',
      droppedCitations: total
    };
  }
  // Every figure in the answer must be present in a cited chunk (the quote proves the chunk is
  // relevant; this proves the numbers were not invented or taken from somewhere else).
  const evidence = new Set<string>();
  for (const c of citations) for (const n of numbersIn(normCache.get(c.chunkId) ?? '')) evidence.add(n);
  const answerNumbers = [...new Set(numbersIn(output.answer))];
  const missing = answerNumbers.filter((n) => !evidence.has(n));
  const tolerated = aggregation && missing.length <= 1 && answerNumbers.length - missing.length >= 2;
  if (missing.length > 0 && !tolerated) {
    return {
      kind: 'refusal',
      message: REFUSAL_MESSAGE,
      reason: 'unsupported_figures',
      droppedCitations: total - citations.length
    };
  }
  const citedText = [...new Set(citations.map((c) => c.chunkId))]
    .map((id) => byId.get(id)?.text ?? '')
    .join('\n');
  // the server-added aggregation caveat is not the model's claim: leave it out of the check
  if (!answerSupported(output.answer.replace(AGGREGATION_CAVEAT, ''), citedText)) {
    return {
      kind: 'refusal',
      message: REFUSAL_MESSAGE,
      reason: 'unsupported_answer',
      droppedCitations: total - citations.length
    };
  }
  return {
    kind: 'answer',
    answer: output.answer,
    citations,
    verified: true,
    droppedCitations: total - citations.length
  };
}
