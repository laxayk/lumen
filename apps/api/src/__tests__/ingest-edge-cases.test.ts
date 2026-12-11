/**
 * LUM-034: edge-case fixtures through the REAL upload route, the REAL worker and the REAL parsers.
 * Only the embedder is faked (fast, deterministic); one real-embedder run lives in ingestion-e2e.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { IngestionWorker } from '../jobs/ingestion-worker';
import { createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../test-fixtures');
const pdf = (n: string) => readFileSync(join(fixtures, 'pdf', n));
const doc = (n: string) => readFileSync(join(fixtures, 'docs', n));

let t: Harness;
let worker: IngestionWorker;
let app: ReturnType<typeof createApp>;
let gate: Promise<void> | undefined;
let embedCalls = 0;

const logs: string[] = [];
const logger = createLogger('info', new Writable({ write: (c, _e, cb) => (logs.push(String(c)), cb()) }));

function newWorker(): IngestionWorker {
  return new IngestionWorker({
    repos: t.repos,
    logger,
    loadTokenCounter: async () => (s) => s.split(/\s+/).length,
    embed: async (texts) => {
      embedCalls++;
      if (gate) await gate;
      return texts.map(() => axisVector(1));
    }
    // default parser: the real PDF/DOCX/TXT/MD parsers
  });
}

beforeAll(async () => {
  t = await createHarness();
  worker = newWorker();
  app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger,
    checkDb: async () => true,
    repos: t.repos,
    ingestion: worker,
    guards: createGuards({ ...DEFAULT_LIMITS, uploadPerMin: 10_000, ipPerMin: 100_000 })
  });
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => {
  gate = undefined;
  embedCalls = 0;
  logs.length = 0;
});

type Who = 'A' | 'B';
const upload = (buf: Buffer, name: string, who: Who = 'A', path = '/documents') => {
  const r = request(app).post(path).attach('file', buf, name);
  return who === 'A' ? t.asUserA(r) : t.asUserB(r);
};
const userId = (w: Who) => (w === 'A' ? t.a.id : t.b.id);
const chunkCount = async (w: Who, id: string) => t.repos.chunks.countByDocument(userId(w), id);

/** Upload, wait for the worker, report what the user would see. */
async function outcome(buf: Buffer, name: string, who: Who = 'A') {
  const res = await upload(buf, name, who);
  if (res.status !== 202)
    return {
      kind: 'rejected' as const,
      status: res.status,
      message: res.body.error.message as string,
      id: undefined
    };
  await worker.idle();
  const d = await t.repos.documents.get(userId(who), res.body.id);
  return { kind: d!.status, status: 202, message: d!.error, id: res.body.id as string };
}

describe('bad files end failed or rejected, with a readable reason and no chunks', () => {
  const failing: Array<[string, () => Buffer, string, RegExp]> = [
    ['scanned PDF (no text layer)', () => pdf('scanned.pdf'), 'scan.pdf', /text layer|scanned/i],
    ['password-protected PDF', () => pdf('encrypted.pdf'), 'locked.pdf', /password-protected/i],
    ['corrupt PDF', () => pdf('corrupt.pdf'), 'broken.pdf', /corrupt/i],
    ['blank PDF', () => pdf('empty-blank.pdf'), 'blank.pdf', /no readable content|no text/i],
    [
      'PDF without pages',
      () => pdf('empty-no-pages.pdf'),
      'nopages.pdf',
      /no readable content|corrupt|no text/i
    ],
    [
      'whitespace-only txt',
      () => Buffer.from('   \n\n\t  \n'),
      'spaces.txt',
      /no readable text|no readable content|empty/i
    ]
  ];
  it.each(failing)('%s', async (_label, make, name, message) => {
    const o = await outcome(make(), name);
    expect(o.kind).toBe('failed');
    expect(o.message).toMatch(message);
    expect(o.message!.length).toBeLessThan(200);
    expect(await chunkCount('A', o.id!)).toBe(0);
    expect(embedCalls).toBe(0);
    const row = await t.repos.documents.get(t.a.id, o.id!);
    expect(row).toMatchObject({ isCurrent: false });
  });

  const rejected: Array<[string, () => Buffer, string, number]> = [
    ['zero-byte pdf', () => Buffer.alloc(0), 'zero.pdf', 415],
    ['zero-byte txt', () => Buffer.alloc(0), 'zero.txt', 415],
    ['plain text renamed .pdf', () => pdf('not-a-pdf.pdf'), 'fake.pdf', 415],
    ['PDF renamed .docx', () => pdf('normal-40.pdf'), 'wrong.docx', 415],
    ['DOCX renamed .pdf', () => doc('agreement.docx'), 'wrong2.pdf', 415],
    [
      'executable renamed .txt',
      () => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300, 1)]),
      'tool.txt',
      415
    ],
    ['unsupported extension', () => Buffer.from('<html></html>'), 'page.html', 415],
    ['file that is not a docx', () => doc('not-a-docx.docx'), 'bad.docx', 415],
    ['no extension', () => Buffer.from('plain'), 'README', 415]
  ];
  it.each(rejected)('%s is rejected up front and creates nothing', async (_label, make, name, status) => {
    const before = (await t.repos.documents.list(t.a.id)).length;
    const o = await outcome(make(), name);
    expect(o).toMatchObject({ kind: 'rejected', status });
    expect(o.message).toMatch(/unsupported|corrupt|PDF, DOCX, TXT or MD/i);
    expect((await t.repos.documents.list(t.a.id)).length).toBe(before);
  });

  it('a file over 10 MB is rejected with 413 and a size message', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024 + 10, 65)]);
    const before = (await t.repos.documents.list(t.a.id)).length;
    const o = await outcome(big, 'huge.pdf');
    expect(o).toMatchObject({ kind: 'rejected', status: 413 });
    expect(o.message).toMatch(/10 MB/);
    expect((await t.repos.documents.list(t.a.id)).length).toBe(before);
  });

  it('a file exactly at the limit is not rejected for size', async () => {
    const edge = Buffer.alloc(10 * 1024 * 1024, 'a');
    const res = await upload(edge, 'edge.txt');
    expect(res.status).toBe(202);
    await worker.idle();
  }, 60_000);

  it('failure messages and logs never contain document text', async () => {
    const secret = 'ZEBRA-SECRET-PAYLOAD';
    const o = await outcome(Buffer.from(`%PDF-1.4 ${secret} not really a pdf`), 'secret.pdf');
    expect(o.kind).toBe('failed');
    expect(o.message).not.toContain(secret);
    expect(logs.join('')).not.toContain(secret);
  });
});

describe('good files in other shapes', () => {
  it('non-English text is ingested verbatim and findable by keyword', async () => {
    const samples: Array<[string, string, string]> = [
      ['de.txt', 'Die Kündigungsfrist beträgt sechzig Tage. Überstunden werden vergütet.', 'kündigungsfrist'],
      ['ru.txt', 'Срок уведомления о расторжении договора составляет шестьдесят дней.', 'расторжении'],
      ['ar.txt', 'مدة الإشعار بإنهاء العقد هي ستون يوما من تاريخ الإخطار الكتابي.', 'الإشعار'],
      ['hi.md', '# अनुबंध\n\nसमाप्ति की सूचना अवधि साठ दिन है।', 'सूचना'],
      [
        'ja.txt',
        '契約の解除には六十日前の書面による通知が必要です。',
        '契約の解除には六十日前の書面による通知が必要です'
      ]
    ];
    for (const [name, text, probe] of samples) {
      const o = await outcome(Buffer.from(text, 'utf8'), name);
      expect(o.kind, name).toBe('ready');
      const chunks = await t.repos.chunks.listByDocument(t.a.id, o.id!);
      expect(chunks.map((c) => c.content).join('\n'), name).toContain(
        text.replace(/^# /, '').split('\n')[0]!.slice(0, 6)
      );
      const hits = await t.repos.chunks.searchText(t.a.id, probe, { documentIds: [o.id!] });
      expect(hits.length, `keyword search for ${name}`).toBeGreaterThan(0);
    }
  });

  it('UTF-16 text with a BOM, DOCX, Markdown and a long table PDF become ready', async () => {
    for (const [name, buf] of [
      ['utf16-edge.txt', doc('utf16.txt')],
      ['agreement-edge.docx', doc('agreement.docx')],
      ['guide-edge.md', doc('guide.md')],
      ['table-edge.pdf', pdf('table-multipage.pdf')],
      ['long-edge.pdf', pdf('long-120.pdf')]
    ] as const) {
      const o = await outcome(buf, name);
      expect(o.kind, name).toBe('ready');
      expect(await chunkCount('A', o.id!), name).toBeGreaterThan(0);
    }
  });

  it('tables stay tables through the whole route', async () => {
    const o = await outcome(pdf('table-simple.pdf'), 'table-keep.pdf');
    expect(o.kind).toBe('ready');
    const kinds = (await t.repos.chunks.listByDocument(t.a.id, o.id!)).map((c) => c.kind);
    expect(kinds).toContain('table');
  });
});

describe('concurrency and lifecycle', () => {
  it('two uploads at once (same user and different users) are ready and independent', async () => {
    const [a1, a2, b1] = await Promise.all([
      upload(Buffer.from('first doc about apples'), 'c1.txt'),
      upload(Buffer.from('second doc about pears'), 'c2.txt'),
      upload(Buffer.from('first doc about apples'), 'c1.txt', 'B')
    ]);
    expect([a1.status, a2.status, b1.status]).toEqual([202, 202, 202]);
    await worker.idle();
    for (const [who, r] of [
      ['A', a1],
      ['A', a2],
      ['B', b1]
    ] as const) {
      expect((await t.repos.documents.get(userId(who), r.body.id))?.status).toBe('ready');
      expect(await chunkCount(who, r.body.id)).toBeGreaterThan(0);
    }
    // B's identical bytes are a separate, independent document
    expect(a1.body.id).not.toBe(b1.body.id);
    const apples = await t.repos.chunks.searchText(t.b.id, 'apples');
    expect(apples.every((h) => h.userId === t.b.id)).toBe(true);
  });

  it('delete during processing aborts the job and leaves nothing', async () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const res = await upload(Buffer.from('to be deleted while processing'), 'del-mid.txt');
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 100)); // job reaches the embedder and waits on the gate
    expect((await t.asUserA(request(app).get(`/documents/${res.body.id}`))).body.progress).toMatchObject({
      stage: 'embedding'
    });
    expect((await t.asUserA(request(app).delete(`/documents/${res.body.id}`))).status).toBe(204);
    release();
    await worker.idle();
    expect(await t.repos.documents.get(t.a.id, res.body.id)).toBeUndefined();
    const left = await t.h.sql`select count(*)::int n from chunks where document_id = ${res.body.id}`;
    expect(left[0]!.n).toBe(0);
  });

  it('re-uploading while a document is processing never double-ingests', async () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const first = await upload(Buffer.from('original body of the policy'), 'busy.txt');
    expect(first.status).toBe(202);
    const same = await upload(Buffer.from('original body of the policy'), 'busy-copy.txt');
    expect(same.status).toBe(409);
    expect(same.body.error).toMatchObject({ code: 'duplicate', documentId: first.body.id });
    const changed = await upload(Buffer.from('a different body'), 'busy.txt');
    expect(changed.status).toBe(409);
    expect(changed.body.error).toMatchObject({ code: 'replace_required', documentId: first.body.id });
    const replace = await upload(
      Buffer.from('a different body'),
      'busy.txt',
      'A',
      `/documents/${first.body.id}/replace`
    );
    expect(replace.status).toBe(409);
    expect(replace.body.error.code).toBe('replace_in_progress');
    release();
    await worker.idle();
    expect((await t.repos.documents.get(t.a.id, first.body.id))?.status).toBe('ready');
    const afterwards = await upload(
      Buffer.from('a different body'),
      'busy.txt',
      'A',
      `/documents/${first.body.id}/replace`
    );
    expect(afterwards.status).toBe(202);
    await worker.idle();
    const rows = (await t.repos.documents.list(t.a.id)).filter((d) => d.name === 'busy.txt');
    expect(rows.filter((d) => d.isCurrent)).toHaveLength(1);
    expect(rows.filter((d) => d.isCurrent)[0]!.version).toBe(2);
  });

  it('restart during processing: stuck documents are re-queued by a new worker and complete', async () => {
    const stuck = await t.repos.documents.create(t.a.id, {
      name: 'restart.pdf',
      sha256: 'restart-sha',
      mime: 'application/pdf',
      size: 10,
      file: pdf('normal-40.pdf')
    });
    // the "crashed" run had already written some chunks
    await t.h.sql`insert into chunks (document_id, user_id, content, embedding, position)
      values (${stuck.id}, ${t.a.id}, 'half-written', ${JSON.stringify(axisVector(9))}::vector, 0)`;
    const rebooted = newWorker();
    expect(await rebooted.recover()).toBeGreaterThanOrEqual(1);
    await rebooted.idle();
    const row = await t.repos.documents.get(t.a.id, stuck.id);
    expect(row).toMatchObject({ status: 'ready', isCurrent: true, pages: 40 });
    const contents = (await t.repos.chunks.listByDocument(t.a.id, stuck.id)).map((c) => c.content);
    expect(contents).not.toContain('half-written');
    expect(contents.length).toBeGreaterThan(10);
  });

  it('a failed document does not block re-uploading the same file after it is fixed', async () => {
    const bad = await outcome(Buffer.from('%PDF-1.4 garbage that is not a pdf'), 'fixme.pdf');
    expect(bad.kind).toBe('failed');
    const retry = await outcome(pdf('normal-40.pdf'), 'fixme.pdf');
    expect(retry.kind).toBe('ready');
    expect((await t.repos.documents.get(t.a.id, retry.id!))?.version).toBe(2);
  });
});
