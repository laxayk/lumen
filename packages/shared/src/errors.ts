import { z } from 'zod';

/** Every error response from the API has exactly this shape. */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string()
  })
});
export type ApiError = z.infer<typeof apiErrorSchema>;
