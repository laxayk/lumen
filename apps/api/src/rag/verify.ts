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
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Strip leading/trailing ellipsis markers the model likes to add. */
const stripEllipsis = (q: string) => q.replace(/^\s*(\.{3}|…)\s*/, '').replace(/\s*(\.{3}|…)\s*$/, '');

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
      reason: 'not_answerable' | 'no_valid_citation';
      droppedCitations: number;
    };

export interface VerifyInput {
  output: ModelAnswer;
  retrieved: RetrievedChunk[];
  /** The authenticated user asking the question. */
  userId: string;
}

export function verifyAnswer({ output, retrieved, userId }: VerifyInput): VerifyResult {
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
    const quote = normalizeForMatch(stripEllipsis(String(cite.quote ?? '')));
    if (quote.replace(/[^\p{L}\p{N}]/gu, '').length < 2) continue; // empty / trivial quote
    let text = normCache.get(chunk.id);
    if (text === undefined) {
      text = normalizeForMatch(chunk.text);
      normCache.set(chunk.id, text);
    }
    if (!text.includes(quote)) continue; // fabricated or paraphrased
    const key = `${chunk.id}\u0000${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({
      chunkId: chunk.id,
      quote: String(cite.quote).trim(),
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
  return {
    kind: 'answer',
    answer: output.answer,
    citations,
    verified: true,
    droppedCitations: total - citations.length
  };
}
