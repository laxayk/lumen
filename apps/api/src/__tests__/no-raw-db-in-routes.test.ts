import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const routesDir = fileURLToPath(new URL('../routes', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []
  );
}

/** Routes must go through repo/*; they may not import the DB driver, ORM or schema. */
describe('routes never touch the database directly', () => {
  const forbidden = [
    /from\s+['"]drizzle-orm/,
    /from\s+['"]postgres['"]/,
    /from\s+['"][./]+\/db(\/|['"])/,
    /\bdb\.(select|insert|update|delete|execute|transaction)\b/,
    /\bsql`/
  ];
  for (const file of walk(routesDir)) {
    if (file.endsWith('.test.ts')) continue;
    it(file.slice(routesDir.length + 1), () => {
      const src = readFileSync(file, 'utf8');
      for (const re of forbidden) expect(src, String(re)).not.toMatch(re);
    });
  }
});
