/* eslint-disable no-console */
/**
 * Eval runner (LUM-033). Drives the REAL pipeline (rag/pipeline.ts: rewrite -> retrieve -> gate ->
 * generate -> verify) over the corpus in eval/corpus/ using the REAL embedder and a scratch DB.
 *
 *   npx tsx apps/api/eval/download.ts            # once
 *   DATABASE_URL=postgres://localhost:5432/lumen_b npm run eval -w @lumen/api [-- --fresh]
 *
 * LLM: real Groq when GROQ_API_KEY is set, otherwise a deterministic extractive FAKE (clearly
 * labelled in the output). With the fake LLM only the retrieval/gate numbers (cosines, threshold
 * sweep) are meaningful; answer quality needs the real key.
 *
 * Safety: refuses to run unless the database name contains "lumen_b" or "eval". Never logs
 * prompts; prints only questions, ids and scores.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { createDb, createSql } from '../src/db/client';
import { runMigrations } from '../src/db/migrate';
import { embedPassages, embedQuery, loadTokenCounter } from '../src/embed';
import { IngestionWorker } from '../src/jobs/ingestion-worker';
import { LlmBudget } from '../src/limits';
import { createGroqClient, type ChatRequest, type ChatResult } from '../src/llm/groq';
import { createLogger } from '../src/logger';
import { createRepos } from '../src/repo';
import { DEFAULT_GATE_CONFIG, relevanceGate } from '../src/rag/gate';
import type { ChatLlm } from '../src/rag/generate';
import { runPipeline, type HistoryItem, type PipelineOutcome } from '../src/rag/pipeline';
import { retrieve } from '../src/rag/retrieve';

const here = dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: join(here, '../../../.env'), quiet: true });

interface Case {
  id: string;
  doc: string | null;
  type: 'answerable' | 'table' | 'aggregation' | 'followup' | 'unanswerable';
  question: string;
  expect: 'answer' | 'refuse' | 'answer_or_refuse';
  mustInclude?: string[];
  quote?: string;
  followUpOf?: string;
}
interface CorpusDoc {
  id: string;
  file: string;
  mime: string;
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');

// ---------------- fake LLM (no key) ----------------
const STOP = new Set(
  'the a an of to in is are what which who how many much does do for and or on at by with from that this it its be as was were has have had when where why not within under per'.split(
    ' '
  )
);
const toks = (s: string) =>
  (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.,$%-]*/gu) ?? []).filter(
    (w) => !STOP.has(w) && w.length > 1
  );

function fakeLlm(): ChatLlm {
  return {
    async chat(req: ChatRequest): Promise<ChatResult> {
      const sys = req.messages[0]?.content ?? '';
      const user = req.messages[1]?.content ?? '';
      const base = { model: 'fake-extractive', degraded: false };
      if (sys.startsWith('You rewrite')) {
        const conv = /<<<CONVERSATION\n([\s\S]*?)\nEND CONVERSATION>>>/.exec(user)?.[1] ?? '';
        const lastUser = [...conv.matchAll(/^User: (.*)$/gm)].pop()?.[1] ?? '';
        const q = /Follow-up question: (.*)$/s.exec(user)?.[1] ?? '';
        return { ...base, content: `${lastUser} ${q}`.trim() };
      }
      const q = /QUESTION:\n([\s\S]*?)(?:\n\nThis question may need|$)/.exec(user)?.[1] ?? '';
      const qw = new Set(toks(q));
      const passages = [...user.matchAll(/<<<PASSAGE id="([^"]*)"[^>]*>>>\n([\s\S]*?)\n<<<END PASSAGE>>>/g)];
      let best = { score: 0, id: '', quote: '' };
      for (const [, id, text] of passages) {
        for (const line of (text ?? '').split('\n')) {
          const lw = new Set(toks(line));
          if (lw.size === 0) continue;
          let hit = 0;
          for (const w of qw) if (lw.has(w)) hit++;
          const score = hit / Math.max(1, qw.size);
          if (score > best.score) best = { score, id: id ?? '', quote: line.trim().slice(0, 200) };
        }
      }
      const answerable = best.score >= 0.5 && best.quote.length > 3;
      return {
        ...base,
        content: JSON.stringify(
          answerable
            ? { answerable: true, answer: best.quote, citations: [{ chunkId: best.id, quote: best.quote }] }
            : { answerable: false, answer: '', citations: [] }
        )
      };
    }
  };
}

/**
 * PROPOSED stricter keyword signal (evaluated offline here, not in production code): a chunk is a
 * keyword hit only if it contains >= 2 distinct significant query words (or the only one, if the
 * query has just one). The production full-text query ORs EVERY word incl. "the"/"of", so every
 * query "hits" something (see REPORT.md).
 */
const SW = new Set(
  `${[...STOP].join(' ')} der die das den dem des ein eine und ist wie was wer wird sind von mit für auf im the la el los las de del que por una un es qué cuál`.split(
    ' '
  )
);
function strictKeywordHit(query: string, texts: string[]): boolean {
  const q = [...new Set((query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !SW.has(w)))];
  if (q.length === 0) return false;
  const need = Math.min(2, q.length);
  return texts.some((t) => {
    const words = new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
    return q.filter((w) => words.has(w)).length >= need;
  });
}

// ---------------- main ----------------
const databaseUrl = process.env.DATABASE_URL ?? 'postgres://localhost:5432/lumen_b';
const dbName = new URL(databaseUrl).pathname.slice(1);
if (!/lumen_b|eval/.test(dbName)) {
  console.error(
    `Refusing to run against database "${dbName}" (scratch databases only: name must contain lumen_b or eval).`
  );
  process.exit(2);
}
const fresh = process.argv.includes('--fresh');
const apiKey = process.env.GROQ_API_KEY;
const usingFake = !apiKey;

await runMigrations(databaseUrl);
const sql = createSql(databaseUrl);
const repos = createRepos(createDb(sql));
const logger = createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() }));
const worker = new IngestionWorker({ repos, logger, embed: (t) => embedPassages(t), loadTokenCounter });

const manifest = JSON.parse(readFileSync(join(here, 'corpus.json'), 'utf8')) as { documents: CorpusDoc[] };
const cases = (JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')) as { cases: Case[] }).cases;

// eval user (fixed email so documents can be reused between runs)
const email = 'eval-runner@example.test';
const user =
  (await repos.users.findByEmail(email)) ??
  (await repos.users.create({ email, passwordHash: 'not-a-real-hash' }));
if (!user) throw new Error('could not create eval user');

const existing = await repos.documents.list(user.id);
if (fresh) for (const d of existing) await repos.documents.delete(user.id, d.id);

const docIdByKey = new Map<string, string>();
for (const d of manifest.documents) {
  const data = readFileSync(join(here, 'corpus', d.file));
  const sha256 = createHash('sha256').update(data).digest('hex');
  const found = fresh ? undefined : await repos.documents.findBySha256(user.id, sha256);
  if (found && found.status === 'ready') {
    docIdByKey.set(d.id, found.id);
    console.log(`reuse   ${d.id} (${found.pages ?? '?'} pages)`);
    continue;
  }
  const t0 = Date.now();
  const doc = await repos.documents.create(user.id, {
    name: d.file,
    sha256,
    mime: d.mime,
    size: data.length,
    file: data
  });
  worker.enqueue(user.id, doc.id);
  await worker.idle();
  const done = await repos.documents.get(user.id, doc.id);
  if (done?.status !== 'ready') throw new Error(`ingest failed for ${d.id}: ${done?.error ?? 'unknown'}`);
  docIdByKey.set(d.id, doc.id);
  console.log(`ingest  ${d.id} -> ${done.pages} pages in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

const llm: ChatLlm = usingFake
  ? fakeLlm()
  : createGroqClient({
      apiKey,
      mainModel: process.env.GROQ_MODEL_MAIN,
      fastModel: process.env.GROQ_MODEL_FAST
    });
const budget = new LlmBudget({ perUserPerDay: 100000, globalPerDay: 100000 });
const deps = { repos, llm, embedQuery, budget };
console.log(
  `\nLLM: ${usingFake ? 'FAKE extractive (answer quality below is NOT meaningful)' : 'real Groq'}   gate minCosine=${DEFAULT_GATE_CONFIG.minCosine}\n`
);

interface Row {
  c: Case;
  outcome: PipelineOutcome;
  best: number | undefined;
  keyword: boolean;
  strictKw: boolean;
  passedGate: boolean;
  correct: boolean;
  citationsValid: boolean | null;
  note: string;
}
const rows: Row[] = [];
const byId = new Map<string, Row>();

for (const c of cases) {
  const history: HistoryItem[] = [];
  if (c.followUpOf) {
    const prev = byId.get(c.followUpOf);
    if (prev) {
      history.push({ role: 'user', content: prev.c.question, status: 'ok' });
      history.push({
        role: 'assistant',
        content: prev.outcome.content,
        status: prev.outcome.kind === 'answer' ? 'ok' : 'refused'
      });
    }
  }
  // Gate signals for the plain question (follow-ups are rewritten inside the pipeline: skipped).
  let best: number | undefined;
  let keyword = false;
  let strictKw = false;
  if (c.type !== 'followup') {
    const retrieved = await retrieve(repos, embedQuery, user.id, c.question, {});
    const d = relevanceGate(retrieved);
    best = d.bestCosine;
    keyword = d.keywordHit;
    strictKw = strictKeywordHit(
      c.question,
      retrieved.map((x) => x.text)
    );
  }
  // Groq's free tier allows ~8000 tokens/minute per model: wait out 429s instead of aborting the run.
  const runWithRetry = async (): Promise<PipelineOutcome> => {
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        return await runPipeline(deps, user.id, c.question, history, []);
      } catch (e) {
        const err = e as { code?: string; retryAfterSeconds?: number };
        // 429s and transient provider failures (timeouts, 5xx while both model buckets are drained)
        if (err.code !== 'rate_limited' && err.code !== 'llm_unavailable') throw e;
        const wait = Math.min(70, (err.retryAfterSeconds ?? 20) + 3);
        console.log(`  (provider busy: ${err.code}, waiting ${wait}s)`);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
    }
    throw new Error('provider stayed rate limited');
  };
  const outcome = await runWithRetry();
  const answered = outcome.kind === 'answer';
  const text = answered ? norm(`${outcome.content} ${outcome.citations.map((x) => x.quote).join(' ')}`) : '';
  const hasAll = (c.mustInclude ?? []).every((m) => text.includes(norm(m)));
  let correct = false;
  let note = '';
  if (c.expect === 'refuse') correct = !answered;
  else if (c.expect === 'answer') correct = answered && hasAll;
  else {
    correct =
      !answered ||
      (hasAll &&
        outcome.kind === 'answer' &&
        (outcome.caveat !== undefined || /retrieved|based on|rows/i.test(outcome.content)));
    if (answered && !correct) note = 'aggregation without rows/caveat';
  }
  let citationsValid: boolean | null = null;
  if (answered) {
    citationsValid = outcome.citations.every(
      (x) =>
        (x.passage != null &&
          norm(x.passage).includes(
            norm(x.quote)
              .replace(/\s*\|\s*/g, ' ')
              .trim()
          )) ||
        (x.passage != null &&
          norm(x.passage)
            .replace(/\s*\|\s*/g, ' ')
            .includes(norm(x.quote).replace(/\s*\|\s*/g, ' ')))
    );
  }
  const gatePass =
    outcome.kind === 'answer' ||
    (outcome.kind === 'refused' && outcome.refusal.reason !== 'no_relevant_passages');
  const row: Row = {
    c,
    outcome,
    best,
    keyword,
    strictKw,
    passedGate: gatePass,
    correct,
    citationsValid,
    note
  };
  rows.push(row);
  byId.set(c.id, row);
}

// ---------------- report ----------------
const f = (n: number | undefined) => (n === undefined ? '  -  ' : n.toFixed(3));
console.log('| id | type | expect | best cosine | kw (prod) | kw (strict) | outcome | ok |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  const out =
    r.outcome.kind === 'answer'
      ? 'answered'
      : r.outcome.refusal.reason === 'no_relevant_passages'
        ? 'refused (gate)'
        : `refused (${r.outcome.refusal.reason})`;
  console.log(
    `| ${r.c.id} | ${r.c.type} | ${r.c.expect} | ${f(r.best)} | ${r.keyword ? 'Y' : 'n'} | ${r.c.type === 'followup' ? '-' : r.strictKw ? 'Y' : 'n'} | ${out} | ${r.correct ? 'PASS' : 'FAIL'}${r.note ? ` (${r.note})` : ''} |`
  );
}

const pct = (a: number, b: number) => (b === 0 ? 'n/a' : `${((100 * a) / b).toFixed(0)}% (${a}/${b})`);
const pos = rows.filter((r) => r.c.expect === 'answer');
const neg = rows.filter((r) => r.c.expect === 'refuse');
console.log(
  `\nAnswerable answered correctly with a citation: ${pct(pos.filter((r) => r.correct && r.outcome.kind === 'answer').length, pos.length)}`
);
console.log(
  `Unanswerable refused:                          ${pct(neg.filter((r) => r.correct).length, neg.length)}`
);
const cited = rows.filter((r) => r.citationsValid !== null);
console.log(
  `Answers whose citations all verify in-chunk:   ${pct(cited.filter((r) => r.citationsValid).length, cited.length)}`
);
console.log(
  `Aggregation cases behaving per D7:             ${pct(rows.filter((r) => r.c.type === 'aggregation' && r.correct).length, rows.filter((r) => r.c.type === 'aggregation').length)}`
);

// Threshold sweeps over the gate only.
const sweep = rows.filter((r) => r.best !== undefined && r.c.type !== 'followup');
const sp = sweep.filter((r) => r.c.expect !== 'refuse');
const sn = sweep.filter((r) => r.c.expect === 'refuse');
const modes: [string, (r: Row, t: number) => boolean][] = [
  ['production rule (cosine >= T1 OR prod keyword hit)', (r, t) => (r.best ?? 0) >= t || r.keyword],
  ['cosine only', (r, t) => (r.best ?? 0) >= t],
  ['cosine >= T1 OR strict keyword hit (proposed)', (r, t) => (r.best ?? 0) >= t || r.strictKw]
];
for (const [name, pass] of modes) {
  console.log(`\nGate sweep: ${name}`);
  console.log('| T1 | answerable passing gate | unanswerable blocked by gate |');
  console.log('|---|---|---|');
  for (let t = 0.78; t <= 0.9001; t += 0.01) {
    const ap = sp.filter((r) => pass(r, t)).length;
    const nb = sn.filter((r) => !pass(r, t)).length;
    console.log(`| ${t.toFixed(2)} | ${pct(ap, sp.length)} | ${pct(nb, sn.length)} |`);
  }
}
const range = (rs: Row[]) =>
  rs.length
    ? `min ${Math.min(...rs.map((r) => r.best ?? 1)).toFixed(3)} / max ${Math.max(...rs.map((r) => r.best ?? 0)).toFixed(3)}`
    : 'n/a';
console.log(`\nBest cosine, answerable:   ${range(sp)}`);
console.log(`Best cosine, unanswerable: ${range(sn)}`);
console.log(
  `Unanswerable with keyword hit: ${
    sn
      .filter((r) => r.keyword)
      .map((r) => r.c.id)
      .join(', ') || 'none'
  }`
);

await sql.end({ timeout: 5 });
process.exit(0);
