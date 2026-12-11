/** Live progress of a running ingestion (in memory only; gone after restart or completion). */
export interface IngestionProgress {
  stage: 'queued' | 'parsing' | 'embedding' | 'saving';
  /** Page currently being embedded (1-based), when known. */
  page: number | null;
  totalPages: number | null;
  /** Human-readable, e.g. "Embedding page 3 of 12". */
  label: string;
}

/**
 * Seam between the upload route and the ingestion worker (jobs/ingestion-worker.ts).
 * The default is a no-op, so documents stay "processing" when no worker is wired in (tests).
 *
 * Contract honoured by the real worker: on success `documents.activateVersion(userId, id)`;
 * on failure `documents.update(userId, id, {status:'failed', error})` and no chunks left behind.
 */
export interface IngestionQueue {
  enqueue(userId: string, documentId: string): void | Promise<void>;
  /** Stop a queued or running job for a document being deleted. Safe to call for unknown ids. */
  cancel?(userId: string, documentId: string): void;
  progress?(userId: string, documentId: string): IngestionProgress | undefined;
}

export const noopIngestionQueue: IngestionQueue = {
  enqueue() {
    /* no worker wired in */
  }
};
