import { z } from 'zod';

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  db: z.enum(['up', 'down']),
  /** Which answer engine runs: real Groq, the extractive demo model, or none (chat unavailable). */
  llm: z.enum(['groq', 'fake', 'none'])
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
