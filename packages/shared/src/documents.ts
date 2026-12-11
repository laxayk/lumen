import { z } from 'zod';

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'txt', 'md'] as const;

export const documentStatusSchema = z.enum(['processing', 'ready', 'failed']);
export type DocumentStatus = z.infer<typeof documentStatusSchema>;

/** A document as returned by GET /documents and GET /documents/:id (never includes file bytes). */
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
  createdAt: z.string()
});
export type DocumentDto = z.infer<typeof documentSchema>;

/** Response of POST /documents (202). */
export const uploadResponseSchema = z.object({ id: z.string(), status: documentStatusSchema });
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

/** Response of GET /documents. */
export const documentListSchema = z.object({ documents: z.array(documentSchema) });
export type DocumentList = z.infer<typeof documentListSchema>;
