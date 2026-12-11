import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .string()
      .min(1)
      .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// URL'),
    SESSION_SECRET: z.string().min(32, 'must be at least 32 characters'),
    WEB_ORIGIN: z.string().url(),
    GROQ_API_KEY: z.string().optional(),
    GROQ_MODEL_MAIN: z.string().default('llama-3.3-70b-versatile'),
    GROQ_MODEL_FAST: z.string().default('llama-3.1-8b-instant'),
    RATE_UPLOAD_PER_MIN: z.coerce.number().int().min(1).default(20),
    RATE_CHAT_PER_MIN: z.coerce.number().int().min(1).default(10),
    RATE_IP_PER_MIN: z.coerce.number().int().min(1).default(300),
    LLM_DAILY_PER_USER: z.coerce.number().int().min(1).default(100),
    LLM_DAILY_GLOBAL: z.coerce.number().int().min(1).default(1000),
    /** Best raw cosine a passage needs for the relevance gate to let a question through (default 0.84). */
    GATE_MIN_COSINE: z.coerce.number().min(0).max(1).optional(),
    INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info')
  })
  .superRefine((env, ctx) => {
    // The .env.example placeholder is long enough to pass the length check; never allow it in production.
    if (env.NODE_ENV === 'production' && env.SESSION_SECRET.startsWith('change-me')) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'must not be the .env.example placeholder in production'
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
