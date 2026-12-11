import { createApp } from './app';
import { EnvError, loadEnv } from './config';
import { createDb, createSql, pingDb } from './db';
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
  const app = createApp({ env, logger, checkDb: () => pingDb(sql), repos: createRepos(createDb(sql)) });
  const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'api listening'));

  const shutdown = (): void => {
    server.close(() => {
      void sql.end({ timeout: 2 }).finally(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
