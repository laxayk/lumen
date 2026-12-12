import type { Repos } from '../repo';
import type { RetrievedChunk } from './types';

export const VECTOR_TOP_K = 20;
export const TEXT_TOP_K = 20;
export const FINAL_TOP_K = 6;
/** Reciprocal rank fusion constant (the usual default). */
const RRF_K = 60;

// Function words in a few languages. 'simple' full-text search ORs every query word, so without this
// every question would "hit" on "the", "of", "der", "de"... Language-agnostic otherwise.
const STOP_WORDS = new Set(
  `a an the and or but if of to in on at by for with from into over under about as is are was were be been being am do does did
   what which who whom whose when where why how this that these those it its i you he she we they me my your our their there here
   not no yes can could should would will shall may might must have has had than then so such any all some
   der die das den dem des ein eine einer eines einem einen und oder aber ist sind war waren wird werden wie was wer wo wann warum von zu mit auf für im ist nicht
   le la les un une des du de et ou mais est sont était qui que quoi où quand pourquoi comment dans sur pour par avec ce cette ces ne pas
   el los las unos unas del y o pero es son era quien que donde cuando porque como en con por para no
   il lo gli uno una di e ma è sono che chi dove quando perché come nel con per non
   o os as um uma do da dos das e mas é são que quem onde quando porque como em com por para não
   het een van en of maar is zijn wat wie waar wanneer waarom hoe in op met voor niet`
    .split(/\s+/)
    .filter(Boolean)
);

/** Distinct query words that carry meaning (stop words and 1-character tokens removed). */
export function significantTerms(query: string): string[] {
  const tokens = query.toLowerCase().match(/[\p{L}\p{N}\p{M}]{2,64}/gu) ?? [];
  return [...new Set(tokens.filter((t) => !STOP_WORDS.has(t)))];
}

/**
 * Meaningful keyword evidence for the relevance gate: the chunk contains at least
 * min(2, number of significant query terms) DISTINCT significant terms. One shared stop word or one
 * incidental word is not evidence; a query with a single significant term needs just that term.
 */
export function keywordSignal(chunkText: string, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const words = new Set(chunkText.toLowerCase().match(/[\p{L}\p{N}\p{M}]{2,64}/gu) ?? []);
  let hits = 0;
  for (const t of terms) if (words.has(t)) hits++;
  return hits >= Math.min(2, terms.length);
}

export interface RetrieveOptions {
  /** Restrict to these documents (foreign ids simply match nothing). Empty/omitted = all. */
  documentIds?: string[] | undefined;
  limit?: number;
}

export type EmbedQuery = (text: string) => Promise<number[]>;

/**
 * Hybrid retrieval: vector top-20 + full-text top-20 (both already limited to the user's CURRENT
 * chunks by the repo), merged by reciprocal rank fusion, top 6 returned.
 *
 * Ordering uses RRF only. For the relevance gate (LUM-018) every returned chunk also carries the
 * raw `cosine` (also for keyword-only hits, computed separately) and `keywordHit`.
 */
export async function retrieve(
  repos: Repos,
  embedQuery: EmbedQuery,
  userId: string,
  query: string,
  options: RetrieveOptions = {}
): Promise<RetrievedChunk[]> {
  const text = query.trim();
  if (!text) return [];
  const scope = options.documentIds && options.documentIds.length > 0 ? options.documentIds : undefined;
  const embedding = await embedQuery(text);

  const [vectorHits, textHits] = await Promise.all([
    repos.chunks.searchVector(userId, embedding, { limit: VECTOR_TOP_K, documentIds: scope }),
    repos.chunks.searchText(userId, text, { limit: TEXT_TOP_K, documentIds: scope })
  ]);

  const fused = new Map<string, { hit: (typeof vectorHits)[number]; rrf: number }>();
  const add = (hits: typeof vectorHits): void => {
    hits.forEach((hit, rank) => {
      const entry = fused.get(hit.id) ?? { hit, rrf: 0 };
      entry.rrf += 1 / (RRF_K + rank + 1);
      fused.set(hit.id, entry);
    });
  };
  add(vectorHits);
  add(textHits);

  const top = [...fused.values()]
    .sort((a, b) => b.rrf - a.rrf || a.hit.position - b.hit.position)
    .slice(0, options.limit ?? FINAL_TOP_K);

  const vectorScores = new Map(vectorHits.map((h) => [h.id, h.score]));
  const terms = significantTerms(text);
  const missing = top.filter((t) => !vectorScores.has(t.hit.id)).map((t) => t.hit.id);
  const extra = await repos.chunks.cosineScores(userId, embedding, missing);

  return top.map(({ hit }) => ({
    id: hit.id,
    userId: hit.userId,
    documentId: hit.documentId,
    documentName: hit.documentName,
    version: hit.documentVersion,
    page: hit.page ?? 1,
    ...(hit.section ? { section: hit.section } : {}),
    kind: hit.kind,
    text: hit.content,
    cosine: vectorScores.get(hit.id) ?? extra.get(hit.id),
    keywordHit: keywordSignal(hit.content, terms)
  }));
}
