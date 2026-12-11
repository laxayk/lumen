import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { runMigrations } from './migrate';

config({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required to run migrations.');
  process.exit(1);
}
runMigrations(url).then(
  () => console.warn('migrations applied'),
  (err: unknown) => {
    console.error('migration failed:', err instanceof Error ? err.message : 'unknown error');
    process.exit(1);
  }
);
