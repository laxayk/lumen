import { createApp } from './app';
import { EnvError, loadEnv } from './config';
import { createDb, createSql, pingDb } from './db';
import { embedderLoaded, embedPassages, embedQuery, loadTokenCounter, warmEmbedder } from './embed';
import { startSessionPurge } from './jobs/session-purge';
import { createAnalyser } from './jobs/analysis';
import { IngestionWorker } from './jobs/ingestion-worker';
import { createGuards } from './limits';
import { createFakeLlm } from './llm/fake';
import { createGroqClient } from './llm/groq';
import { createLogger } from './logger';
import { createRepos } from './repo';

function main(): void {
  let env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvError) {
      console.error(`${err.message}\nSee .env.example. Refusing to start.`);
      process.exit(1);
    }
    throw err;
  }
  const logger = createLogger(env.LOG_LEVEL);
  const sql = createSql(env.DATABASE_URL);
  const repos = createRepos(createDb(sql));
  startSessionPurge(repos, logger);
  const guards = createGuards({
    uploadPerMin: env.RATE_UPLOAD_PER_MIN,
    chatPerMin: env.RATE_CHAT_PER_MIN,
    ipPerMin: env.RATE_IP_PER_MIN,
    budget: { perUserPerDay: env.LLM_DAILY_PER_USER, globalPerDay: env.LLM_DAILY_GLOBAL },
    quota: {
      maxDocsPerUser: env.MAX_DOCS_PER_USER,
      maxBytesPerUser: env.MAX_BYTES_PER_USER,
      maxTotalDocs: env.MAX_TOTAL_DOCS,
      maxTotalBytes: env.MAX_TOTAL_BYTES
    }
  });
  // Without GROQ_API_KEY chat answers 503 llm_not_configured (uploads and the library still work).
  // LLM_MODE=fake (never in production, enforced by the env schema) uses the extractive demo model.
  const llmKind: 'groq' | 'fake' | 'none' =
    env.LLM_MODE === 'fake' ? 'fake' : env.GROQ_API_KEY ? 'groq' : 'none';
  const llm =
    llmKind === 'fake'
      ? createFakeLlm()
      : env.GROQ_API_KEY
        ? createGroqClient({
            apiKey: env.GROQ_API_KEY,
            ...(env.LLM_BASE_URL ? { baseUrl: env.LLM_BASE_URL.replace(/\/+$/, '') } : {}),
            mainModel: env.GROQ_MODEL_MAIN,
            fastModel: env.GROQ_MODEL_FAST
          })
        : undefined;
  if (llmKind === 'fake')
    logger.warn('LLM_MODE=fake: answers are extractive demo output, not a language model');
  const analyse = createAnalyser(llm, guards.budget);
  const worker = new IngestionWorker({
    repos,
    logger,
    embed: (texts) => embedPassages(texts, env.EMBED_BATCH),
    batchSize: env.EMBED_BATCH,
    timeoutMs: env.INGEST_TIMEOUT_MS,
    loadTokenCounter,
    modelReady: embedderLoaded,
    concurrency: env.INGEST_CONCURRENCY,
    analyse
  });
  const app = createApp({
    env,
    logger,
    checkDb: () => pingDb(sql),
    llmKind,
    repos,
    ingestion: worker,
    embedQuery,
    guards,
    analyse,
    ...(env.GATE_MIN_COSINE !== undefined ? { gate: { minCosine: env.GATE_MIN_COSINE } } : {}),
    ...(llm ? { llm } : {})
  });
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, 'api listening');
    if (llmKind === 'none')
      logger.warn('chat disabled: GROQ_API_KEY is not set (set it, or LLM_MODE=fake for the demo model)');
    // Warm the embedding model in the background: on a first run it downloads (~118 MB).
    warmEmbedder()
      .then(() => logger.info('embedding model ready'))
      .catch((err: unknown) =>
        logger.error(
          { err: err instanceof Error ? err.message : 'unknown' },
          'embedding model failed to load'
        )
      );
    worker
      .recover()
      .then((n) => n > 0 && logger.info({ count: n }, 're-queued interrupted ingestions'))
      .catch((err: unknown) => logger.error({ err }, 'ingestion recovery failed'));
  });

  const shutdown = (): void => {
    server.close(() => {
      void sql.end({ timeout: 2 }).finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
