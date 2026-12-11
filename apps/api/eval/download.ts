/* eslint-disable no-console */
/**
 * Downloads the eval corpus into eval/corpus/ and verifies SHA-256 (no documents are committed).
 *   npx tsx apps/api/eval/download.ts
 * `sha256` in corpus.json is the hash of the file AS DOWNLOADED (before any `transform`).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, 'corpus');
mkdirSync(dir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(here, 'corpus.json'), 'utf8')) as {
  documents: { id: string; file: string; url: string; sha256: string; transform?: string }[];
};
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let failed = 0;
for (const d of manifest.documents) {
  const target = join(dir, d.file);
  const raw = join(dir, `${d.file}.raw`);
  if (existsSync(raw) && sha(readFileSync(raw)) === d.sha256) {
    console.log(`ok (cached)  ${d.id}`);
    continue;
  }
  const res = await fetch(d.url, { headers: { 'user-agent': 'lumen-eval-downloader' } });
  if (!res.ok) {
    console.error(`FAIL ${d.id}: HTTP ${res.status}`);
    failed++;
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== d.sha256) {
    console.error(`FAIL ${d.id}: checksum mismatch (got ${sha(buf)}); the publisher changed the file`);
    failed++;
    continue;
  }
  writeFileSync(raw, buf);
  const out =
    d.transform === 'strip-html-tags' ? Buffer.from(buf.toString('utf8').replace(/<[^>]+>/g, '')) : buf;
  writeFileSync(target, out);
  console.log(`ok           ${d.id}  ${(buf.length / 1024).toFixed(0)} KB`);
}
process.exit(failed ? 1 : 0);
