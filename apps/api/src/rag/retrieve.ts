import type { Repos } from '../repo';
import type { RetrievedChunk } from './types';

export const VECTOR_TOP_K = 20;
export const TEXT_TOP_K = 20;
export const FINAL_TOP_K = 8;
/** Reciprocal rank fusion constant (the usual default). */
const RRF_K = 60;

export interface RetrieveOptions {
  /** Restrict to these documents (foreign ids simply match nothing). Empty/omitted = all. */
  documentIds?: string[] | undefined;
  limit?: number;
}

export type EmbedQuery = (text: string) => Promise<number[]>;

/**
 * Hybrid retrieval: vector top-20 + full-text top-20 (both already limited to the user's CURRENT
 * chunks by the repo), merged by reciprocal rank fusion, top 8 returned.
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
  const keywordIds = new Set(textHits.map((h) => h.id));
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
    keywordHit: keywordIds.has(hit.id)
  }));
}
