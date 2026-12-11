import { z } from 'zod';

/** Every error response from the API has exactly this shape. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    /** Present on 409 duplicate / replace_required: the existing document the client should point at. */
    documentId: z.string().optional(),
    /** Present on 429 / 503 (rate limit, daily budget, busy): seconds until a retry makes sense. */
    retryAfterSeconds: z.number().int().positive().optional()
  })
});
export type ApiError = z.infer<typeof apiErrorSchema>;
