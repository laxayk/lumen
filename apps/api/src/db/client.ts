import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import postgres from 'postgres';

export type Sql = ReturnType<typeof postgres>;

/**
 * Connection options derived from the URL. TLS comes from `?sslmode=require` in DATABASE_URL (Neon).
 * Behind a transaction-mode pooler (Neon's `-pooler` host, PgBouncer) prepared statements do not
 * survive between queries, so they are switched off; `DB_PREPARE=false|true` overrides the guess.
 */
export function postgresOptions(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env
): postgres.Options<Record<string, postgres.PostgresType>> {
  let host = '';
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    /* an invalid URL is reported by the driver / env validation */
  }
  const pooled = /-pooler\./.test(host) || /pgbouncer=true/.test(databaseUrl);
  const override = env.DB_PREPARE;
  return {
    prepare: override === 'true' ? true : override === 'false' ? false : !pooled,
    // Serverless Postgres may need a few seconds to wake up; idle sockets are recycled before the
    // provider drops them.
    connect_timeout: 15,
    idle_timeout: 20,
    max_lifetime: 30 * 60,
    onnotice: () => {}
  };
}

export function createSql(databaseUrl: string): Sql {
  return postgres(databaseUrl, { max: 10, ...postgresOptions(databaseUrl) });
}

/** Resolves true when `select 1` works within the timeout; never throws. */
export async function pingDb(sql: Sql, timeoutMs = 2000): Promise<boolean> {
  try {
    await Promise.race([
      sql`select 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs).unref())
    ]);
    return true;
  } catch {
    return false;
  }
}

export type Db = PostgresJsDatabase<typeof schema>;

export function createDb(sql: Sql): Db {
  return drizzle(sql, { schema });
}
