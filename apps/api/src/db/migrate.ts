import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { postgresOptions } from './client';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Apply all pending migrations. Safe to run repeatedly: applied ones are tracked and skipped. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  // Dedicated single connection so migrations never share a pool with the app.
  const sql = postgres(databaseUrl, { max: 1, ...postgresOptions(databaseUrl) });
  try {
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await sql.end({ timeout: 5 });
  }
}
