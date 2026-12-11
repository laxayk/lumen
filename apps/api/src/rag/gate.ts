/**
 * Relevance gate (LUM-018, decision D2): decides whether to call the LLM at all.
 *
 * Uses RAW cosine similarity (not RRF rank scores, which are not comparable to a cutoff) plus a
 * keyword-hit signal from full-text search. Refuse when the best cosine is below
 * `minCosine` AND no retrieved chunk has a keyword hit. Optionally (`minCosineWithKeyword` > 0)
 * a keyword hit alone is not enough when the vector evidence is below that floor.
 *
 * multilingual-e5 cosines are compressed into a high band (unrelated text often scores ~0.75-0.80),
 * so the default 0.84 was measured on the real retrieval pipeline (apps/api/eval/REPORT.md) and is
 * overridable with GATE_MIN_COSINE. It has not yet been checked against the real LLM.
 */
import type { RetrievedChunk } from './types.js';

const SMALLTALK = new Set(
  `hi hello hey hallo hola bonjour ok okay k thanks thank thx ty you yes no yep nope bye goodbye cheers please sure cool great good morning evening gracias danke merci`.split(
    ' '
  )
);

/**
 * "hi", "?", "ok thanks": too little to search with. They embed into the relevant cosine band
 * (0.84-0.88 in QA) and would reach the LLM, so they are refused before retrieval.
 * Single real words ("refunds") are allowed.
 */
export function isTooShortQuestion(question: string): boolean {
  const words = question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const chars = words.reduce((n, w) => n + w.length, 0);
  if (chars < 3) return true;
  return words.every((w) => SMALLTALK.has(w));
}

export interface GateConfig {
  /** T1: best raw cosine needed to pass without a keyword hit. */
  minCosine: number;
  /** Floor applied even when a keyword hit exists (0 = disabled). */
  minCosineWithKeyword: number;
  /** How many closest passages to return in a refusal. */
  closestCount: number;
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  minCosine: 0.84,
  minCosineWithKeyword: 0,
  closestCount: 5
};

export interface ClosestPassage {
  chunkId: string;
  documentId: string;
  documentName: string;
  version: number;
  page: number;
  section?: string | undefined;
  cosine?: number | undefined;
  keywordHit: boolean;
  /** First ~200 characters, for the "what I searched" panel. */
  snippet: string;
}

export type GateDecision =
  | { pass: true; bestCosine: number; keywordHit: boolean }
  | {
      pass: false;
      reason: 'no_results' | 'low_relevance';
      bestCosine: number | undefined;
      keywordHit: boolean;
      closest: ClosestPassage[];
    };

export function relevanceGate(retrieved: RetrievedChunk[], config: Partial<GateConfig> = {}): GateDecision {
  const cfg = { ...DEFAULT_GATE_CONFIG, ...config };
  const cosines = retrieved.map((c) => c.cosine).filter((v): v is number => typeof v === 'number');
  const bestCosine = cosines.length ? Math.max(...cosines) : undefined;
  const keywordHit = retrieved.some((c) => c.keywordHit === true);

  const cosineOk = bestCosine !== undefined && bestCosine >= cfg.minCosine;
  const keywordOk = keywordHit && (bestCosine ?? 0) >= cfg.minCosineWithKeyword;

  if (retrieved.length > 0 && (cosineOk || keywordOk))
    return { pass: true, bestCosine: bestCosine ?? 0, keywordHit };

  const closest = [...retrieved]
    .sort((a, b) => (b.cosine ?? -1) - (a.cosine ?? -1))
    .slice(0, cfg.closestCount)
    .map((c) => ({
      chunkId: c.id,
      documentId: c.documentId,
      documentName: c.documentName,
      version: c.version,
      page: c.page,
      section: c.section,
      cosine: c.cosine,
      keywordHit: c.keywordHit === true,
      snippet: c.text.replace(/\s+/g, ' ').slice(0, 200)
    }));
  return {
    pass: false,
    reason: retrieved.length === 0 ? 'no_results' : 'low_relevance',
    bestCosine,
    keywordHit,
    closest
  };
}
