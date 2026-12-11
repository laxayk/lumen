import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import {
  DOCUMENT_MAX_BYTES,
  type DocumentDto,
  type DocumentProgress,
  type DocumentList,
  type UploadResponse
} from '@lumen/shared';
import type { ResolvedDeps } from '../app';
import { detectFileType } from '../documents/file-type';
import { HttpError, badRequest, notFound, sendError } from '../http';
import { currentUser, requireAuth } from '../middleware/auth';
import type { DocumentMeta } from '../repo';

export function toDocumentDto(d: DocumentMeta, progress?: DocumentProgress): DocumentDto {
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
    progress: d.status === 'processing' ? (progress ?? null) : null
  };
}

/** Multer decodes filenames as latin1; browsers send UTF-8. Also strip paths and control chars. */
export function cleanFileName(raw: string): string {
  const decoded = Buffer.from(raw, 'latin1').toString('utf8');
  const base = decoded.split(/[\\/]/).pop() ?? '';
  const printable = [...base].filter((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code > 0x1f && code !== 0x7f;
  });
  return printable.join('').trim().slice(0, 200);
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
    limit: deps.uploadRateLimit?.limit ?? 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Per user (runs after requireAuth), not per IP.
    keyGenerator: (req) => req.user?.id ?? 'anonymous',
    validate: { keyGeneratorIpFallback: false },
    handler: (_req, res) => sendError(res, 429, 'rate_limited', 'Too many uploads, try again in a minute')
  });

  router.use('/documents', requireAuth(repos));

  router.post('/documents', uploadLimiter, parseUpload, async (req, res) => {
    const user = currentUser(req);
    const file = req.file;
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
    const sameContent = await repos.documents.findBySha256(user.id, sha256);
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

    const latest = await repos.documents.findLatestByName(user.id, name);
    if (latest && latest.status !== 'failed') {
      throw new HttpError(
        409,
        'replace_required',
        `A document named "${name}" already exists with different content. Replace it to upload a new version.`,
        latest.id
      );
    }

    const doc = await repos.documents.create(user.id, {
      name,
      sha256,
      mime: type.mime,
      size: file.size,
      file: file.buffer,
      // A previous failed attempt under this name keeps its row; the retry is the next version.
      version: latest ? latest.version + 1 : 1
    });
    try {
      await ingestion.enqueue(user.id, doc.id);
    } catch {
      await repos.documents.update(user.id, doc.id, {
        status: 'failed',
        error: 'Could not start processing, please retry'
      });
      throw new HttpError(503, 'queue_unavailable', 'Could not start processing, please retry');
    }
    const body: UploadResponse = { id: doc.id, status: doc.status };
    res.status(202).json(body);
  });

  router.get('/documents', async (req, res) => {
    const user = currentUser(req);
    const all = await repos.documents.list(user.id);
    // Hide superseded versions; keep current, in-flight and failed ones.
    const visible = all.filter((d) => d.isCurrent || d.status !== 'ready');
    const body: DocumentList = {
      documents: visible.map((d) => toDocumentDto(d, ingestion.progress?.(user.id, d.id)))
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
    res.json(toDocumentDto(doc, ingestion.progress?.(user.id, doc.id)));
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
