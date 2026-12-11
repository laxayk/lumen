import type { Logger } from 'pino';
import { chunkDocumentAsync } from '../ingest/chunker';
import { parsePdf } from '../ingest/pdf';
import { parseDocx } from '../ingest/docx';
import { parseMarkdown, parseTxt } from '../ingest/text';
import { IngestError, type Chunk, type ParsedDocument } from '../ingest/types';
import type { Repos } from '../repo';
import { toDocumentColumns } from '../ingest/analyse';
import type { Analyser } from './analysis';
import type { IngestionProgress, IngestionQueue } from './ingestion-queue';

export type Parser = (data: Uint8Array, mime: string) => Promise<ParsedDocument>;

export interface IngestionWorkerOptions {
  repos: Repos;
  logger: Logger;
  /** Embeds passages in order. Real: `embedPassages` from ../embed. */
  embed: (texts: string[]) => Promise<number[][]>;
  /** True once the embedding model is loaded; until then the progress label says it is being prepared. */
  modelReady?: () => boolean;
  /** Token counter shared with the embedder. Real: `loadTokenCounter` from ../embed. */
  loadTokenCounter: () => Promise<(text: string) => number>;
  /** Parallel jobs. Default 1: the embedder needs ~0.75-1.7 GB RSS. */
  concurrency?: number;
  /** Chunks per embedder call (also the progress/cancellation granularity). Default 8. */
  batchSize?: number;
  parse?: Parser;
  /** Injection scan + AI summary after the document is ready. Failures never affect `ready`. */
  analyse?: Analyser;
  /** Wall-clock limit for the parse step and for analysis (default 120 s). */
  timeoutMs?: number;
  /** A document whose ingestion starts more than this many times is failed (default 2). */
  maxAttempts?: number;
}

/** A job failure with a message that is safe and useful to show to the user. */
class JobFailure extends Error {}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new JobFailure(message)), ms);
  });
  // The underlying work cannot be cancelled; it is abandoned (its result is ignored).
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

const GENERIC_FAILURE = 'Processing failed unexpectedly. Please delete the document and upload it again.';

export const defaultParser: Parser = async (data, mime) => {
  switch (mime) {
    case 'application/pdf':
      return parsePdf(data);
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return parseDocx(data);
    case 'text/plain':
      return parseTxt(data);
    case 'text/markdown':
      return parseMarkdown(data);
    default:
      throw new IngestError('unsupported', 'This file type is not supported.');
  }
};

class Cancelled extends Error {}
/** Nothing to do: the document is gone or already settled. Must not touch its chunks. */
class Skipped extends Error {}

const key = (userId: string, documentId: string): string => `${userId}:${documentId}`;

/**
 * In-process ingestion queue: parse -> chunk -> embed (batched) -> one transaction -> activate.
 * Failures leave zero chunks and a user-readable `error`. Deleting a document cancels its job.
 */
export class IngestionWorker implements IngestionQueue {
  private readonly waiting: Array<{ userId: string; documentId: string }> = [];
  private readonly known = new Set<string>(); // queued or running
  private readonly cancelled = new Set<string>();
  private readonly progressMap = new Map<string, IngestionProgress>();
  private running = 0;
  private idleResolvers: Array<() => void> = [];
  private counter?: Promise<(text: string) => number>;

  constructor(private readonly o: IngestionWorkerOptions) {}

  enqueue(userId: string, documentId: string): void {
    const k = key(userId, documentId);
    if (this.known.has(k)) return;
    this.known.add(k);
    this.cancelled.delete(k);
    this.progressMap.set(k, { stage: 'queued', page: null, totalPages: null, label: 'Waiting to start' });
    this.waiting.push({ userId, documentId });
    this.pump();
  }

  cancel(userId: string, documentId: string): void {
    const k = key(userId, documentId);
    if (!this.known.has(k)) return;
    this.cancelled.add(k);
    const idx = this.waiting.findIndex((w) => key(w.userId, w.documentId) === k);
    if (idx !== -1) {
      this.waiting.splice(idx, 1);
      this.finish(k);
    }
  }

  progress(userId: string, documentId: string): IngestionProgress | undefined {
    return this.progressMap.get(key(userId, documentId));
  }

  /** Resolves when nothing is queued or running (tests, graceful shutdown). */
  idle(): Promise<void> {
    if (this.known.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  /**
   * Boot recovery: re-queue every document left in 'processing' by a previous run.
   * Returns how many were queued.
   */
  async recover(): Promise<number> {
    const stuck = await this.o.repos.documents.listAllProcessing();
    for (const d of stuck) this.enqueue(d.userId, d.id);
    return stuck.length;
  }

  private pump(): void {
    const limit = this.o.concurrency ?? 1;
    while (this.running < limit) {
      const next = this.waiting.shift();
      if (!next) return;
      this.running++;
      void this.run(next.userId, next.documentId).finally(() => {
        this.running--;
        this.finish(key(next.userId, next.documentId));
        this.pump();
      });
    }
  }

  private finish(k: string): void {
    this.known.delete(k);
    this.cancelled.delete(k);
    this.progressMap.delete(k);
    if (this.known.size === 0) {
      const rs = this.idleResolvers;
      this.idleResolvers = [];
      for (const r of rs) r();
    }
  }

  private async run(userId: string, documentId: string): Promise<void> {
    const k = key(userId, documentId);
    const { repos, logger } = this.o;
    try {
      await this.process(userId, documentId, k);
    } catch (err) {
      if (err instanceof Skipped) return;
      if (err instanceof Cancelled) {
        // Deleted while processing: the delete already removed rows; make sure no chunks remain.
        await repos.chunks.deleteByDocument(userId, documentId).catch(() => undefined);
        logger.info({ documentId }, 'ingestion cancelled');
        return;
      }
      const message = err instanceof IngestError || err instanceof JobFailure ? err.message : GENERIC_FAILURE;
      logger.warn({ err, documentId }, 'ingestion failed');
      try {
        await repos.chunks.deleteByDocument(userId, documentId);
        await repos.documents.update(userId, documentId, { status: 'failed', error: message });
      } catch (cleanupErr) {
        logger.error({ err: cleanupErr, documentId }, 'ingestion cleanup failed');
      }
    }
  }

  private checkCancelled(k: string): void {
    if (this.cancelled.has(k)) throw new Cancelled();
  }

  private setProgress(k: string, p: IngestionProgress): void {
    if (this.progressMap.has(k)) this.progressMap.set(k, p);
  }

  private async process(userId: string, documentId: string, k: string): Promise<void> {
    const { repos } = this.o;
    const doc = await repos.documents.get(userId, documentId);
    if (!doc || doc.status !== 'processing') throw new Skipped();
    // Crash-loop guard: a file that kills the process would otherwise be re-queued on every boot.
    const attempts = await repos.documents.incrementAttempts(userId, documentId);
    if (attempts !== undefined && attempts > (this.o.maxAttempts ?? 2)) {
      throw new JobFailure(
        'Processing this file was interrupted repeatedly, so it was stopped. Try a different export of the document.'
      );
    }
    const file = await repos.documents.getFile(userId, documentId);
    if (!file) throw new IngestError('corrupt', 'The stored file is missing. Please upload it again.');

    let coverage: { emptyPages: number[]; lowConfidencePages: number[] } = {
      emptyPages: [],
      lowConfidencePages: []
    };
    this.setProgress(k, { stage: 'parsing', page: null, totalPages: null, label: 'Reading the document' });
    const parsed = await withTimeout(
      (this.o.parse ?? defaultParser)(new Uint8Array(file), doc.mime),
      this.o.timeoutMs ?? 120_000,
      'Reading this document took too long and was stopped. Try a smaller or simpler file.'
    );
    // Pages the parser could not read are stored with the document so the UI can say so.
    coverage = { emptyPages: parsed.emptyPages ?? [], lowConfidencePages: parsed.lowConfidencePages ?? [] };
    this.checkCancelled(k);
    const totalPages = parsed.pages.length;

    this.counter ??= this.o.loadTokenCounter();
    const countTokens = await this.counter;
    // embedPassages throws on blank text, so blank chunks are dropped here (same effect as
    // embed's filterEmbeddable) and vectors stay aligned with the remaining chunks.
    const chunks: Chunk[] = (await chunkDocumentAsync(parsed, { countTokens })).filter(
      (c) => c.text.trim().length > 0
    );
    if (chunks.length === 0) {
      throw new IngestError('empty', 'No readable text was found in this document.');
    }

    const batchSize = this.o.batchSize ?? 8;
    const vectors: number[][] = [];
    for (let i = 0; i < chunks.length; i += batchSize) {
      this.checkCancelled(k);
      // Also notice a delete issued from another process/route that did not call cancel().
      if (!(await repos.documents.get(userId, documentId))) throw new Cancelled();
      const batch = chunks.slice(i, i + batchSize);
      const page = batch[batch.length - 1]?.page ?? null;
      this.setProgress(k, {
        stage: 'embedding',
        page,
        totalPages,
        label:
          this.o.modelReady && !this.o.modelReady()
            ? 'Preparing the embedding model (first run only)'
            : page
              ? `Embedding page ${page} of ${totalPages}`
              : 'Embedding'
      });
      const out = await this.o.embed(batch.map((c) => c.text));
      if (out.length !== batch.length) throw new Error('embedder returned a different number of vectors');
      vectors.push(...out);
    }
    this.checkCancelled(k);

    this.setProgress(k, { stage: 'saving', page: null, totalPages, label: 'Saving' });
    try {
      await repos.chunks.replaceForDocument(
        userId,
        documentId,
        chunks.map((c, position) => ({
          position,
          page: c.page,
          section: c.section ?? null,
          kind: c.kind,
          content: c.text,
          embedding: vectors[position]!
        }))
      );
    } catch (err) {
      // The document was deleted between the last check and the write.
      if ((err as { status?: number }).status === 404) throw new Cancelled();
      throw err;
    }
    const done = await repos.documents.update(userId, documentId, { pages: totalPages, ...coverage });
    if (!done) throw new Cancelled();
    const activated = await repos.documents.activateVersion(userId, documentId);
    if (!activated) {
      // Deleted meanwhile, or a newer version superseded this one: never leave it half-live.
      if (await repos.documents.get(userId, documentId)) {
        throw new IngestError(
          'unsupported',
          'A newer version of this document was uploaded, so this one was not used.'
        );
      }
      throw new Cancelled();
    }

    // The document is ready and searchable now. Analysis is best effort and must never undo that.
    await this.analyse(userId, documentId, chunks);
  }

  private async analyse(userId: string, documentId: string, chunks: Chunk[]): Promise<void> {
    if (!this.o.analyse) return;
    try {
      this.setProgressFor(userId, documentId, 'Summarising');
      const result = await withTimeout(
        this.o.analyse({
          userId,
          chunks: chunks.map((c) => ({ text: c.text, page: c.page, section: c.section }))
        }),
        this.o.timeoutMs ?? 120_000,
        'summary timed out'
      );
      await this.o.repos.documents.update(userId, documentId, toDocumentColumns(result));
    } catch (err) {
      this.o.logger.warn({ err, documentId }, 'document analysis failed (document stays ready)');
    }
  }

  private setProgressFor(userId: string, documentId: string, label: string): void {
    const k = key(userId, documentId);
    if (this.progressMap.has(k)) {
      this.progressMap.set(k, { stage: 'saving', page: null, totalPages: null, label });
    }
  }
}
