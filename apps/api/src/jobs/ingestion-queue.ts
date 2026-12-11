/**
 * Seam between the upload route and the ingestion worker (built separately, LUM-014).
 * The worker module supplies a real implementation; the default does nothing, so documents
 * stay "processing" until a worker is wired in.
 *
 * The worker, when done, must call repos.chunks.insertMany(...) then
 * repos.documents.activateVersion(userId, documentId) (or repos.documents.update(... status:'failed', error)).
 */
export interface IngestionQueue {
  enqueue(userId: string, documentId: string): void | Promise<void>;
}

export const noopIngestionQueue: IngestionQueue = {
  enqueue() {
    /* no worker wired in yet */
  }
};
