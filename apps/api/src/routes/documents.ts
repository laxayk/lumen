import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import {
  DOCUMENT_MAX_BYTES,
  type ContextChunk,
  type DocumentSummary,
  type DocumentDto,
  type DocumentProgress,
  type DocumentList,
  type UploadResponse
} from '@lumen/shared';
import type { ResolvedDeps } from '../app';
import { detectFileType, extensionOf } from '../documents/file-type';
import { HttpError, badRequest, notFound, sendError } from '../http';
import { currentUser, requireAuth } from '../middleware/auth';
import { createAnalyser } from '../jobs/analysis';
import { toDocumentColumns } from '../ingest/analyse';
import { UniqueConflict, type DocumentMeta } from '../repo';

type ContextResponse = { chunks: ContextChunk[] };

export function toDocumentDto(d: DocumentMeta, progress?: DocumentProgress, tablesDetected = 0): DocumentDto {
  return {
    id: d.id,
    name: d.name,
    version: d.version,
    isCurrent: d.isCurrent,
    status: d.status,
    error: d.error,
    mime: d.mime,
    size: d.size,
    pages: d.pages,
    summary: d.summary,
    suggestedQuestions: d.suggestedQuestions,
    createdAt: d.createdAt.toISOString(),
    ...(d.emptyPages ? { emptyPages: d.emptyPages } : {}),
    ...(d.lowConfidencePages ? { lowConfidencePages: d.lowConfidencePages } : {}),
    tablesDetected,
    injectionCount: Array.isArray(d.injectionFlags) ? d.injectionFlags.length : 0,
    hasSummary: Boolean(d.summary),
    progress: d.status === 'processing' ? (progress ?? null) : null
  };
}

// Controls, zero-width and bidirectional override/isolate characters (used to disguise extensions).
const INVISIBLE = new Set([
  0x061c, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff
]);
const MAX_NAME = 200;

/**
 * Multer decodes filenames as latin1; browsers send UTF-8. Strips paths, control and bidi
 * characters, and truncates the stem (never the extension) to MAX_NAME.
 */
export function cleanFileName(raw: string): string {
  const decoded = Buffer.from(raw, 'latin1').toString('utf8');
  const base = decoded.split(/[\\/]/).pop() ?? '';
  const printable = [...base]
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code > 0x1f && !(code >= 0x7f && code <= 0x9f) && !INVISIBLE.has(code);
    })
    .join('')
    .trim();
  const chars = [...printable];
  if (chars.length <= MAX_NAME) return printable;
  const dot = printable.lastIndexOf('.');
  const ext = dot > 0 && printable.length - dot <= 10 ? printable.slice(dot) : '';
  const stem = [...printable.slice(0, ext ? dot : printable.length)];
  return `${stem.slice(0, MAX_NAME - [...ext].length).join('')}${ext}`;
}

const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 5, parts: 8 }
});

/** Runs multer and turns its errors into the standard error shape. */
const parseUpload: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  uploader.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE')
        return next(new HttpError(413, 'payload_too_large', 'File is larger than the 10 MB limit'));
      return next(
        badRequest('Upload must be multipart/form-data with a single "file" field', 'invalid_upload')
      );
    }
    // Malformed multipart bodies surface as plain errors from busboy.
    return next(badRequest('Upload could not be read', 'invalid_upload'));
  });
};

const idParam = z.string().uuid();

export function documentsRouter(deps: ResolvedDeps): Router {
  const { repos } = deps;
  const ingestion = deps.ingestion;
  const router = Router();

  const uploadLimiter = rateLimit({
    windowMs: deps.uploadRateLimit?.windowMs ?? 60_000,
    limit: deps.uploadRateLimit?.limit ?? deps.guards.config.uploadPerMin,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Per user (runs after requireAuth), not per IP.
    keyGenerator: (req) => req.user?.id ?? 'anonymous',
    validate: { keyGeneratorIpFallback: false },
    handler: (_req, res) =>
      sendError(res, 429, 'rate_limited', 'Too many uploads, try again in a minute', undefined, 60)
  });

  router.use('/documents', requireAuth(repos));

  async function findChunkContext(
    userId: string,
    rawDocId: string,
    rawChunkId: string
  ): Promise<ContextResponse> {
    const docId = idParam.safeParse(rawDocId);
    const chunkId = idParam.safeParse(rawChunkId);
    if (!docId.success || !chunkId.success) throw notFound('Passage not found');
    const doc = await repos.documents.get(userId, docId.data);
    const rows = doc ? await repos.chunks.getWithNeighbours(userId, docId.data, chunkId.data) : undefined;
    if (!doc || !rows) throw notFound('Passage not found');
    return {
      chunks: rows.map((c) => ({
        id: c.id,
        page: c.page ?? 1,
        ...(c.section ? { section: c.section } : {}),
        kind: c.kind,
        text: c.content,
        isCited: c.id === chunkId.data
      }))
    };
  }

  /** Validate the uploaded file: name, magic bytes, per-user duplicate content. */
  async function checkUpload(userId: string, file: Express.Multer.File | undefined) {
    if (!file) throw badRequest('Attach a file in the "file" field', 'file_required');
    const name = cleanFileName(file.originalname);
    if (!name) throw badRequest('The file needs a name', 'invalid_upload');
    const type = detectFileType(name, file.buffer);
    if (!type) {
      throw new HttpError(
        415,
        'unsupported_type',
        'Unsupported or corrupt file. Upload a PDF, DOCX, TXT or MD file whose contents match its extension.'
      );
    }
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const sameContent = await repos.documents.findBySha256(userId, sha256);
    if (
      sameContent &&
      sameContent.status !== 'failed' &&
      (sameContent.isCurrent || sameContent.status === 'processing')
    ) {
      throw new HttpError(
        409,
        'duplicate',
        `This exact file is already uploaded as "${sameContent.name}"`,
        sameContent.id
      );
    }
    return { name, type, sha256, file };
  }

  async function storeAndEnqueue(
    userId: string,
    v: { type: { mime: string }; sha256: string; file: Express.Multer.File },
    name: string,
    version: number,
    res: Response,
    /** What a lost race on (user, name, version) means for this caller. */
    onNameRace: 'replace_required' | 'replace_in_progress' = 'replace_required',
    /** For a replace: the version being replaced, whose slot and bytes the new one takes over. */
    replacing?: DocumentMeta
  ): Promise<void> {
    await assertQuota(userId, v.file.size, replacing);
    let doc;
    try {
      doc = await repos.documents.create(userId, {
        name,
        sha256: v.sha256,
        mime: v.type.mime,
        size: v.file.size,
        file: v.file.buffer,
        version
      });
    } catch (err) {
      if (!(err instanceof UniqueConflict)) throw err;
      // Lost a race with a concurrent upload: answer exactly as the sequential check would have.
      const same = await repos.documents.findBySha256(userId, v.sha256);
      if (same && same.status !== 'failed' && (same.isCurrent || same.status === 'processing')) {
        throw new HttpError(
          409,
          'duplicate',
          `This exact file is already uploaded as "${same.name}"`,
          same.id
        );
      }
      const clash = await repos.documents.findLatestByName(userId, name);
      if (onNameRace === 'replace_in_progress') {
        throw new HttpError(
          409,
          'replace_in_progress',
          'Another upload of this document is being processed at the same time. Wait for it to finish.',
          clash?.id
        );
      }
      throw new HttpError(
        409,
        'replace_required',
        `A document named "${name}" already exists with different content. Replace it to upload a new version.`,
        clash?.id
      );
    }
    try {
      await ingestion.enqueue(userId, doc.id);
    } catch {
      await repos.documents.update(userId, doc.id, {
        status: 'failed',
        error: 'Could not start processing, please retry'
      });
      throw new HttpError(503, 'queue_unavailable', 'Could not start processing, please retry');
    }
    const body: UploadResponse = { id: doc.id, status: doc.status };
    res.status(202).json(body);
  }

  /** Per-user and global storage caps, checked before anything is stored. */
  async function assertQuota(userId: string, addBytes: number, replacing?: DocumentMeta): Promise<void> {
    const q = deps.guards.config.quota;
    const live = await repos.documents.countLiveAll();
    if (live >= q.maxTotalDocs) {
      throw new HttpError(
        503,
        'service_busy',
        'Lumen is storing as many documents as it can right now. Please try again later.',
        undefined,
        3600
      );
    }
    const liveBytes = await repos.documents.liveBytesAll();
    if (liveBytes + addBytes - (replacing?.isCurrent ? replacing.size : 0) > q.maxTotalBytes) {
      throw new HttpError(
        503,
        'service_busy',
        'Lumen has run out of storage space for new documents right now. Please try again later.',
        undefined,
        3600
      );
    }
    const used = await repos.documents.usage(userId);
    const docs = used.count + 1 - (replacing?.isCurrent ? 1 : 0);
    const bytes = used.bytes + addBytes - (replacing?.isCurrent ? replacing.size : 0);
    if (docs > q.maxDocsPerUser) {
      throw new HttpError(
        413,
        'quota_exceeded',
        `You have reached the limit of ${q.maxDocsPerUser} documents. Delete a document you no longer need and try again.`
      );
    }
    if (bytes > q.maxBytesPerUser) {
      const mb = Math.round(q.maxBytesPerUser / (1024 * 1024));
      throw new HttpError(
        413,
        'quota_exceeded',
        `Your library would be larger than the ${mb} MB limit. Delete a document you no longer need and try again.`
      );
    }
  }

  /** "report.pdf" -> "report (2).pdf", first free suffix. */
  async function freeCopyName(userId: string, name: string): Promise<string> {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 2; n < 1000; n++) {
      const candidate = `${stem} (${n})${ext}`;
      if (!(await repos.documents.findLatestByName(userId, candidate))) return candidate;
    }
    throw new HttpError(409, 'conflict', 'Too many copies of this document');
  }

  /**
   * Upload. A name clash with different content returns 409 `replace_required` (with the existing
   * documentId) so the client can offer Replace (POST /documents/:id/replace) or, with
   * `?keepBoth=true`, store it as a separate document named "name (2).ext".
   */
  router.post('/documents', uploadLimiter, parseUpload, async (req, res) => {
    const user = currentUser(req);
    const v = await checkUpload(user.id, req.file);
    const latest = await repos.documents.findLatestByName(user.id, v.name);
    if (latest && latest.status !== 'failed') {
      if (req.query.keepBoth !== 'true') {
        throw new HttpError(
          409,
          'replace_required',
          `A document named "${v.name}" already exists with different content. Replace it to upload a new version.`,
          latest.id
        );
      }
      await storeAndEnqueue(user.id, v, await freeCopyName(user.id, v.name), 1, res, 'replace_in_progress');
      return;
    }
    // A previous failed attempt under this name keeps its row; the retry is the next version.
    await storeAndEnqueue(user.id, v, v.name, latest ? latest.version + 1 : 1, res);
  });

  /**
   * Replace: ingest the file as the next version of an existing document. The new version is not
   * current (and not searchable) until it is ready; then one transaction swaps it in and removes
   * the old version's chunks and file. If it fails, the old version stays current and unchanged.
   * Foreign or unknown ids are 404.
   */
  router.post('/documents/:id/replace', uploadLimiter, parseUpload, async (req, res) => {
    const user = currentUser(req);
    const parsed = idParam.safeParse(req.params.id);
    if (!parsed.success) throw notFound('Document not found');
    const target = await repos.documents.get(user.id, parsed.data);
    if (!target) throw notFound('Document not found');
    const v = await checkUpload(user.id, req.file);
    const latest = await repos.documents.findLatestByName(user.id, target.name);
    if (latest?.status === 'processing') {
      throw new HttpError(
        409,
        'replace_in_progress',
        'A new version of this document is still being processed. Wait for it to finish.',
        latest.id
      );
    }
    // The extension must match so the new bytes are parsed correctly; the name stays the old one.
    if (extensionOf(v.name) !== extensionOf(target.name)) {
      throw new HttpError(
        415,
        'unsupported_type',
        'The new version must be the same file type as the original.'
      );
    }
    await storeAndEnqueue(
      user.id,
      v,
      target.name,
      (latest?.version ?? target.version) + 1,
      res,
      'replace_in_progress',
      (await repos.documents.list(user.id)).find((d) => d.name === target.name && d.isCurrent)
    );
  });

  router.get('/documents', async (req, res) => {
    const user = currentUser(req);
    const all = await repos.documents.list(user.id);
    // Hide superseded versions; keep current, in-flight and failed ones.
    const visible = all.filter((d) => d.isCurrent || d.status !== 'ready');
    const tables = await repos.chunks.countTablesByDocuments(
      user.id,
      visible.map((d) => d.id)
    );
    const body: DocumentList = {
      documents: visible.map((d) =>
        toDocumentDto(d, ingestion.progress?.(user.id, d.id), tables.get(d.id) ?? 0)
      )
    };
    res.json(body);
  });

  router.get('/documents/:id', async (req, res) => {
    const user = currentUser(req);
    const parsed = idParam.safeParse(req.params.id);
    if (!parsed.success) throw notFound('Document not found');
    const id = parsed.data;
    const doc = await repos.documents.get(user.id, id);
    if (!doc) throw notFound('Document not found');
    res.json(
      toDocumentDto(
        doc,
        ingestion.progress?.(user.id, doc.id),
        await repos.chunks.countTablesByDocument(user.id, doc.id)
      )
    );
  });

  const analyse = deps.analyse ?? createAnalyser(deps.llm, deps.guards.budget);
  const TOPICS_MARK = '\n\nMain topics: ';

  /**
   * DocumentSummary from the stored columns. injection_flags is NULL until analysis ran ("pending");
   * after it ran, a null summary means generation failed ("failed", the UI offers retry).
   * The overview is AI-generated and is never used as an answer source.
   */
  async function summaryOf(userId: string, d: DocumentMeta): Promise<DocumentSummary> {
    const analysed = d.injectionFlags !== null;
    const status = d.status !== 'ready' || !analysed ? 'pending' : d.summary ? 'ready' : 'failed';
    const [overview, topicsText] = (d.summary ?? '').split(TOPICS_MARK);
    return {
      documentId: d.id,
      documentName: d.name,
      status,
      overview: d.summary ? (overview ?? null) : null,
      topics: topicsText ? topicsText.split('; ').filter(Boolean) : [],
      suggestedQuestions: d.suggestedQuestions ?? [],
      injectionFindings: ((d.injectionFlags ?? []) as Array<{ page: number; snippet: string }>).map((f) => ({
        page: f.page,
        snippet: f.snippet,
        chunkId: null
      })),
      facts: {
        pages: d.pages ?? 0,
        tablesDetected: await repos.chunks.countTablesByDocument(userId, d.id),
        version: d.version,
        uploadedAt: d.createdAt.toISOString(),
        ...(d.emptyPages ? { emptyPages: d.emptyPages } : {}),
        ...(d.lowConfidencePages ? { lowConfidencePages: d.lowConfidencePages } : {})
      }
    };
  }

  async function ownDocument(userId: string, rawId: string | undefined): Promise<DocumentMeta> {
    const parsed = idParam.safeParse(rawId);
    const doc = parsed.success ? await repos.documents.get(userId, parsed.data) : undefined;
    if (!doc) throw notFound('Document not found');
    return doc;
  }

  router.get('/documents/:id/summary', async (req, res) => {
    const user = currentUser(req);
    res.json({ summary: await summaryOf(user.id, await ownDocument(user.id, req.params.id)) });
  });

  /** Re-run the scan and summary for a ready document. Failures return status "failed", never an error. */
  router.post('/documents/:id/summary/retry', deps.guards.chatLimiter, async (req, res) => {
    const user = currentUser(req);
    const doc = await ownDocument(user.id, req.params.id);
    if (doc.status !== 'ready') {
      throw new HttpError(
        409,
        'not_ready',
        'The document is still being processed. Try again when it is ready.'
      );
    }
    const rows = await repos.chunks.listByDocument(user.id, doc.id);
    const result = await analyse({
      userId: user.id,
      chunks: rows.map((c) => ({ text: c.content, page: c.page ?? 1, section: c.section ?? undefined }))
    });
    const updated = await repos.documents.update(user.id, doc.id, toDocumentColumns(result));
    if (!updated) throw notFound('Document not found');
    res.json({ summary: await summaryOf(user.id, updated) });
  });

  /** Source passage of a citation (user-scoped; foreign or removed chunks are 404). */
  router.get('/documents/:id/chunks/:chunkId', async (req, res) => {
    const found = await findChunkContext(currentUser(req).id, req.params.id, req.params.chunkId);
    const cited = found.chunks.find((c) => c.isCited);
    if (!cited) throw notFound('Passage not found');
    const { isCited: _isCited, ...chunk } = cited;
    res.json(chunk);
  });

  /** "View in context": the cited chunk with its previous and next chunk, in document order. */
  router.get('/documents/:id/chunks/:chunkId/context', async (req, res) => {
    const body = await findChunkContext(currentUser(req).id, req.params.id, req.params.chunkId);
    res.json(body);
  });

  /**
   * Hard delete (plan 6a, decision D6): cancels any running ingestion, then removes the file,
   * chunks, embeddings, summary, citations, hash and every other version under the same name, and
   * scrubs chat answers/titles that relied on it, in one transaction (repos.documents.delete).
   * A foreign or unknown id is a 404.
   */
  router.delete('/documents/:id', async (req, res) => {
    const user = currentUser(req);
    const parsed = idParam.safeParse(req.params.id);
    if (!parsed.success) throw notFound('Document not found');
    const doc = await repos.documents.get(user.id, parsed.data);
    if (!doc) throw notFound('Document not found');
    // Every version under this name goes, so stop jobs for all of them first.
    const versions = (await repos.documents.list(user.id)).filter((d) => d.name === doc.name);
    for (const v of versions) ingestion.cancel?.(user.id, v.id);
    const removed = await repos.documents.delete(user.id, doc.id);
    if (!removed) throw notFound('Document not found');
    res.status(204).end();
  });

  return router;
}
