import { config } from 'dotenv';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { runMigrations } from '../../db/migrate';
import * as schema from '../../db/schema';

config({ path: fileURLToPath(new URL('../../../../../.env', import.meta.url)), quiet: true });

/** Tests only ever touch a database whose name contains "test". */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see vitest.global-setup.ts).');
  const name = new URL(url).pathname.slice(1);
  if (!name.includes('test')) {
    throw new Error(`Refusing to run tests against database "${name}": its name must contain "test".`);
  }
  return url;
}

export type TestDb = PostgresJsDatabase<typeof schema>;

export interface TestDbHandle {
  url: string;
  sql: postgres.Sql;
  db: TestDb;
  close: () => Promise<void>;
}

/** Drops everything in the test database and re-applies the migrations from scratch. */
export async function resetTestDb(): Promise<TestDbHandle> {
  const url = testDatabaseUrl();
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE');
  await sql.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE');
  await sql.unsafe('CREATE SCHEMA public');
  await runMigrations(url);
  return { url, sql, db: drizzle(sql, { schema }), close: () => sql.end({ timeout: 5 }) };
}
