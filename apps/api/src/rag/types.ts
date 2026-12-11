/**
 * Shared RAG types (retrieve -> gate -> generate -> verify). Pure data; no DB access here.
 * Developer A's retrieval query produces `RetrievedChunk[]`; the message pipeline composes
 * gate (LUM-018), generation (LUM-019) and verification (LUM-020).
 */

export interface RetrievedChunk {
  /** Chunk id as given to the model and echoed back in citations (string, never trusted). */
  id: string;
  /** Owner. Verification rejects any chunk whose userId differs from the asking user. */
  userId: string;
  documentId: string;
  documentName: string;
  version: number;
  page: number;
  section?: string | undefined;
  kind: 'text' | 'table';
  text: string;
  /** Raw cosine similarity of the query vs this chunk (0..1), if it was a vector hit. */
  cosine?: number | undefined;
  /** True if the full-text (keyword) search matched this chunk. */
  keywordHit?: boolean | undefined;
}

/** The structured JSON the model must return (LUM-019). */
export interface ModelAnswer {
  answerable: boolean;
  answer: string;
  citations: { chunkId: string; quote: string }[];
}

export interface VerifiedCitation {
  chunkId: string;
  /** The model's quote (verified to appear in the chunk text). */
  quote: string;
  documentId: string;
  documentName: string;
  version: number;
  page: number;
  section?: string | undefined;
  kind: 'text' | 'table';
}

/** Standard refusal text shown to the user. */
export const REFUSAL_MESSAGE = "I couldn't find this in your documents.";
