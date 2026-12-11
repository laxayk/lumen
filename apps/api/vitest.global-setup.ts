import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

/**
 * Runs once before any test. Database-backed tests need a scratch database; without this check each
 * of them would fail with its own confusing error. One clear message instead.
 */
export default async function setup(): Promise<void> {
  config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });
  const url = process.env.TEST_DATABASE_URL;
  const help =
    'Create a scratch database whose name contains "test" (never a real one), enable pgvector, and set TEST_DATABASE_URL, e.g.\n' +
    '  createdb lumen_test && psql -d lumen_test -c "CREATE EXTENSION IF NOT EXISTS vector"\n' +
    '  TEST_DATABASE_URL=postgres://localhost:5432/lumen_test npm test\n' +
    '(or put the line in the repo-root .env). The tests drop and recreate the public schema of that database.';
  if (!url) throw new Error(`TEST_DATABASE_URL is not set.\n${help}`);
  let name: string;
  try {
    name = new URL(url).pathname.slice(1);
  } catch {
    throw new Error(`TEST_DATABASE_URL is not a valid URL.\n${help}`);
  }
  if (!name.includes('test')) {
    throw new Error(`TEST_DATABASE_URL points at "${name}", but its name must contain "test".\n${help}`);
  }
  const sql = postgres(url, { max: 1, connect_timeout: 5, onnotice: () => {} });
  try {
    await sql`select 1`;
  } catch {
    throw new Error(
      `Cannot connect to the test database "${name}". Is Postgres running and does the database exist?\n${help}`
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
}
