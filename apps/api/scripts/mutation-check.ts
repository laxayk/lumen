/**
 * Mutation check for tenant isolation (LUM-031).
 *
 * For each mutation: remove ONE `user_id` filter from a repo function, run the isolation suites and
 * require them to FAIL; then restore the file. A mutation that leaves the suites green means a
 * missing isolation test. Run from apps/api:  npm run test:mutation
 * The original file contents are always restored (also on Ctrl-C / errors).
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface Mutation {
  name: string;
  file: string;
  /** Text that locates the function (first occurrence). */
  anchor: string;
  /** Filters to delete, each the first occurrence after the previous one (starting at the anchor). */
  remove: string | string[];
}

const MUTATIONS: Mutation[] = [
  {
    name: 'documents.get without user filter',
    file: 'src/repo/documents.ts',
    anchor: 'async get(userId',
    remove: 'eq(documents.userId, userId), '
  },
  {
    name: 'documents.delete target without user filter',
    file: 'src/repo/documents.ts',
    anchor: 'async delete(userId',
    remove: 'eq(documents.userId, userId), '
  },
  {
    name: 'chunks.searchVector without user filter',
    file: 'src/repo/chunks.ts',
    anchor: 'async searchVector(',
    remove: 'eq(chunks.userId, userId),'
  },
  // searchText has two independent guards (chunks.user_id and the documents join). Removing only one
  // is an equivalent mutant by design (defence in depth), so both are removed here.
  {
    name: 'chunks.searchText without BOTH user guards',
    file: 'src/repo/chunks.ts',
    anchor: 'async searchText(',
    remove: ['eq(documents.userId, userId)', 'eq(chunks.userId, userId),']
  },
  {
    name: 'chunks.searchVector without the documents-join guard and chunk guard',
    file: 'src/repo/chunks.ts',
    anchor: 'async searchVector(',
    remove: ['eq(documents.userId, userId)', 'eq(chunks.userId, userId),']
  },
  {
    name: 'chunks.getWithNeighbours without user filter',
    file: 'src/repo/chunks.ts',
    anchor: 'async getWithNeighbours(',
    remove: 'eq(chunks.userId, userId), '
  },
  {
    name: 'conversations.get without user filter',
    file: 'src/repo/conversations.ts',
    anchor: 'async get(userId',
    remove: 'eq(conversations.userId, userId), '
  },
  {
    name: 'conversations.delete without user filter',
    file: 'src/repo/conversations.ts',
    anchor: 'async delete(userId',
    remove: 'eq(conversations.userId, userId), '
  },
  {
    name: 'messages.listByConversation without user filter',
    file: 'src/repo/messages.ts',
    anchor: 'async listByConversation(',
    remove: 'eq(messages.userId, userId), '
  },
  {
    name: 'citations.listByMessage without user filter',
    file: 'src/repo/citations.ts',
    anchor: 'async listByMessage(',
    remove: 'eq(messageCitations.userId, userId), '
  }
];

const SUITES = [
  'src/__tests__/security-isolation.test.ts',
  'src/__tests__/repo-isolation.test.ts',
  'src/__tests__/retrieve.test.ts',
  'src/__tests__/conversations.test.ts',
  'src/__tests__/hard-delete.test.ts'
];

const out = (s: string): void => void process.stdout.write(`${s}\n`);
const root = fileURLToPath(new URL('..', import.meta.url));
const only = process.argv[2];
const originals = new Map<string, string>();
const restore = (): void => {
  for (const [file, text] of originals) writeFileSync(root + file, text);
};
process.on('SIGINT', () => {
  restore();
  process.exit(130);
});

let survived = 0;
try {
  for (const m of MUTATIONS) {
    if (only && !m.name.includes(only)) continue;
    const original = readFileSync(root + m.file, 'utf8');
    originals.set(m.file, original);
    let mutated = original;
    let cursor = original.indexOf(m.anchor);
    let cut = cursor;
    for (const piece of Array.isArray(m.remove) ? m.remove : [m.remove]) {
      cut = cursor === -1 ? -1 : mutated.indexOf(piece, cursor);
      if (cut === -1) break;
      mutated = mutated.slice(0, cut) + mutated.slice(cut + piece.length);
      cursor = cut;
    }
    if (cut === -1) {
      out(`SKIP    ${m.name}: pattern not found (update the script)`);
      survived++;
      continue;
    }
    writeFileSync(root + m.file, mutated);
    const run = spawnSync('npx', ['vitest', 'run', ...SUITES], { cwd: root, encoding: 'utf8' });
    writeFileSync(root + m.file, original);
    originals.delete(m.file);
    const killed = run.status !== 0;
    const failing = (run.stdout.match(/^\s+×.*$/gm) ?? []).length;
    out(`${killed ? 'KILLED ' : 'SURVIVED'} ${m.name}${killed ? ` (${failing} failing test(s))` : ''}`);
    if (!killed) survived++;
  }
} finally {
  restore();
}
if (survived > 0) {
  console.error(`${survived} mutation(s) survived or were skipped: add isolation tests.`);
  process.exit(1);
}
out('All mutations were detected.');
