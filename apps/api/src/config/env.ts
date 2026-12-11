import { z } from 'zod';

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string()
    .min(1)
    .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL'),
  WEB_ORIGIN: z.string().url(),
  GROQ_API_KEY: z.string().optional(),
  /** Base URL of an OpenAI-compatible Chat Completions API (default: Groq). */
  LLM_BASE_URL: z.string().url().optional(),
  /**
   * `fake` swaps Groq for a deterministic extractive demo model (development, QA, demos without a key).
   * Refused when NODE_ENV=production.
   */
  LLM_MODE: z.enum(['groq', 'fake']).optional(),
  GROQ_MODEL_MAIN: z.string().default('openai/gpt-oss-120b'),
  GROQ_MODEL_FAST: z.string().default('openai/gpt-oss-20b'),
  RATE_UPLOAD_PER_MIN: z.coerce.number().int().min(1).default(20),
  RATE_CHAT_PER_MIN: z.coerce.number().int().min(1).default(10),
  RATE_IP_PER_MIN: z.coerce.number().int().min(1).default(300),
  LLM_DAILY_PER_USER: z.coerce.number().int().min(1).default(100),
  LLM_DAILY_GLOBAL: z.coerce.number().int().min(1).default(1000),
  /** Best raw cosine a passage needs for the relevance gate to let a question through (default 0.84). */
  GATE_MIN_COSINE: z.coerce.number().min(0).max(1).optional(),
  /** Passages per embedder call. Lower = less peak memory (2 for hosts with ~1 GB), higher = faster. */
  EMBED_BATCH: z.coerce.number().int().min(1).max(32).default(8),
  /** Wall-clock limit for parsing one document (and for its summary), in milliseconds. */
  INGEST_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  MAX_DOCS_PER_USER: z.coerce.number().int().min(1).default(30),
  /** Stored bytes per user (current + in-flight documents), default 100 MB. */
  MAX_BYTES_PER_USER: z.coerce
    .number()
    .int()
    .min(1)
    .default(100 * 1024 * 1024),
  /** Stored bytes across all users (files live in the database), default 300 MB. */
  MAX_TOTAL_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .default(300 * 1024 * 1024),
  /** Backstop on live documents across all users. */
  MAX_TOTAL_DOCS: z.coerce.number().int().min(1).default(2000),
  INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  /**
   * Reverse-proxy hops to trust for the client IP (X-Forwarded-For). Vercel rewrite -> Railway is
   * usually 2. Unset: 1 in production (one platform proxy), 0 otherwise.
   */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info')
});

const envSchema = baseSchema.superRefine((env, ctx) => {
  if (env.LLM_MODE === 'fake' && env.NODE_ENV === 'production') {
    ctx.addIssue({
      code: 'custom',
      path: ['LLM_MODE'],
      message: 'the fake demo model must never run in production (unset LLM_MODE or use groq)'
    });
  }
});

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(
    public readonly variables: string[],
    message: string
  ) {
    super(message);
    this.name = 'EnvError';
  }
}

/** Validate an env-like object. Messages name variables but never echo their values. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  // Treat empty strings (e.g. `GROQ_API_KEY=` in .env) as unset.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const result = envSchema.safeParse(cleaned);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
  const variables = [...new Set(result.error.issues.map((i) => String(i.path[0])))];
  throw new EnvError(variables, `Invalid environment configuration:\n${lines.join('\n')}`);
}
