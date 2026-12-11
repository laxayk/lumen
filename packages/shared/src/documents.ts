import { z } from 'zod';

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md'] as const;

export const documentStatusSchema = z.enum(['processing', 'ready', 'failed']);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

/** A document as returned by GET /documents and GET /documents/:id (never includes file bytes). */
export const documentProgressSchema = z.object({
  stage: z.enum(['queued', 'parsing', 'embedding', 'saving']),
  page: z.number().int().nullable(),
  totalPages: z.number().int().nullable(),
  /** e.g. "Embedding page 3 of 12" */
  label: z.string()
});
export type DocumentProgress = z.infer<typeof documentProgressSchema>;

export const documentSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number().int(),
  isCurrent: z.boolean(),
  status: documentStatusSchema,
  /** Human-readable reason when status is "failed", otherwise null. */
  error: z.string().nullable(),
  mime: z.string(),
  size: z.number().int(),
  pages: z.number().int().nullable(),
  summary: z.string().nullable(),
  suggestedQuestions: z.array(z.string()).nullable(),
  createdAt: z.string(),
  /** Live ingestion progress while status is "processing" (omitted otherwise or after a restart). */
  progress: documentProgressSchema.nullable().optional()
});
export type DocumentDto = z.infer<typeof documentSchema>;

/** Response of POST /documents (202). */
export const uploadResponseSchema = z.object({ id: z.string(), status: documentStatusSchema });
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

/** Response of GET /documents. */
export const documentListSchema = z.object({ documents: z.array(documentSchema) });
export type DocumentList = z.infer<typeof documentListSchema>;

/** One passage of a document, as returned for citations. */
export const chunkSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  position: z.number().int(),
  page: z.number().int().nullable(),
  section: z.string().nullable(),
  kind: z.enum(['text', 'table']),
  text: z.string()
});
export type ChunkDto = z.infer<typeof chunkSchema>;

/** Response of GET /documents/:id/chunks/:chunkId/context: neighbours in order, the cited one flagged. */
export const chunkContextSchema = z.object({
  documentId: z.string(),
  documentName: z.string(),
  version: z.number().int(),
  chunks: z.array(chunkSchema.extend({ cited: z.boolean() }))
});
export type ChunkContext = z.infer<typeof chunkContextSchema>;
