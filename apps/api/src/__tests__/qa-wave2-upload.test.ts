/** QA wave 2 (security reviewer): upload attacks, FTS/SQL injection, log leaks. `it.fails` = confirmed defect on develop. */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { axisVector, createHarness, type Harness } from './helpers/harness';
import { logCapture, makeApp, pdfBytes, recordingQueue } from './helpers/qa2';
import { cleanFileName } from '../routes/documents';
import { toOrTsQuery } from '../repo';

let t: Harness;
const queue = recordingQueue();
const app = () => makeApp(t.repos, { ingestion: queue });
const up = (name: string, body: Buffer, who: 'a' | 'b' = 'a') =>
  (who === 'a' ? t.asUserA : t.asUserB)(request(app()).post('/documents')).attach('file', body, name);
const rows = async (uid: string) => (await t.repos.documents.list(uid)).length;

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('filenames', () => {
  it('path traversal, backslashes, NUL and control chars are stripped to a safe basename', async () => {
    const cases: Array<[string, string]> = [
      ['../../etc/passwd.txt', 'passwd.txt'],
      ['..\\..\\windows\\evil.txt', 'evil.txt'],
      ['/abs/path/file.txt', 'file.txt'],
      ['a\u0000b.txt', 'ab.txt'],
      ['line\r\nbreak.txt', 'linebreak.txt'],
      ['  spaced  .txt', 'spaced  .txt']
    ];
    for (const [raw, want] of cases) {
      expect(cleanFileName(Buffer.from(raw, 'utf8').toString('latin1'))).toBe(want);
    }
    const res = await up('x/../../deep/trav.txt', Buffer.from('hello world'));
    expect(res.status).toBe(202);
    expect((await t.repos.documents.get(t.a.id, res.body.id))?.name).toBe('trav.txt');
  });

  it('names that sanitise to nothing are 400, not a row', async () => {
    const before = await rows(t.a.id);
    for (const n of ['/', '\\', '\u0001\u0002', '   ']) {
      const r = await up(n, Buffer.from('hello'));
      expect([400, 415], JSON.stringify(n)).toContain(r.status);
    }
    expect(await rows(t.a.id)).toBe(before);
  });

  it.fails(
    'DEFECT a legitimate long file name loses its extension (cut at 200 chars) and is rejected as 415',
    async () => {
      const r = await up(`${'n'.repeat(210)}.txt`, Buffer.from('hello long name'));
      expect(r.status).toBe(202);
    }
  );

  it.fails(
    'DEFECT bidi override characters survive in the stored name (extension spoofing in the UI)',
    async () => {
      const r = await up('invoice‮txt.exe.txt', Buffer.from('hello bidi'));
      const name = (await t.repos.documents.get(t.a.id, r.body.id))?.name ?? '';
      expect(name).not.toMatch(/‮/);
    }
  );
});

describe('type spoofing and sizes', () => {
  it('html/exe/png/zip/elf renamed to .pdf/.docx/.txt/.md are 415 and create no row', async () => {
    const before = await rows(t.a.id);
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 0)]);
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(50)
    ]);
    const plainZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('xl/workbook.xml')]);
    const cases: Array<[string, Buffer]> = [
      ['a.pdf', html],
      ['b.pdf', exe],
      ['c.docx', html],
      ['d.docx', plainZip],
      ['e.txt', exe],
      ['f.md', png],
      ['g.txt', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0])],
      ['h.exe', Buffer.from('hello')],
      ['i', Buffer.from('hello')],
      ['j.pdf.exe', Buffer.from('%PDF-1.4')],
      ['k.svg', Buffer.from('<svg onload=alert(1)/>')]
    ];
    for (const [n, b] of cases) expect((await up(n, b)).status, n).toBe(415);
    expect(await rows(t.a.id)).toBe(before);
  });

  it('KNOWN LIMIT polyglots pass: an HTML page carrying %PDF- in its first KB is stored as a .pdf (never served; must stay download-only)', async () => {
    const poly = Buffer.from('<!-- %PDF-1.4 --><html><script>alert(1)</script></html>');
    const r = await up('poly.pdf', poly);
    expect(r.status).toBe(202);
    const doc = await t.repos.documents.get(t.a.id, r.body.id);
    expect(doc?.mime).toBe('application/pdf');
  });

  it('a pdf with /JavaScript and a zip that merely contains "word/" are accepted at upload (ingest must cope); no code runs', async () => {
    const js = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\n%%EOF'
    );
    expect((await up('js.pdf', js)).status).toBe(202);
    const fake = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('word/ not really a docx')
    ]);
    expect((await up('fake.docx', fake)).status).toBe(202);
  });

  it('0 byte file is 415; exactly 10 MiB is accepted; 10 MiB + 1 is 413 with no row', async () => {
    const before = await rows(t.a.id);
    expect((await up('empty.txt', Buffer.alloc(0))).status).toBe(415);
    const max = 10 * 1024 * 1024;
    expect((await up('max.txt', Buffer.alloc(max, 0x61))).status).toBe(202);
    expect((await up('over.txt', Buffer.alloc(max + 1, 0x62))).status).toBe(413);
    expect(await rows(t.a.id)).toBe(before + 1);
  });

  it('a zip bomb is only cheap to ACCEPT here (200 KB upload expands to 200 MB); ingest limits are the defence', async () => {
    // Build a stored "docx" whose word/document.xml deflates 1000:1. Only checks upload-time acceptance.
    const body = deflateRawSync(Buffer.alloc(200 * 1024 * 1024, 0x20));
    expect(body.length).toBeLessThan(1024 * 1024);
    const zip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('word/document.xml'),
      body
    ]);
    expect((await up('bomb.docx', zip)).status).toBe(202);
  });
});

describe('multipart edge cases', () => {
  it('no file, wrong field, two files, too many fields, garbage and truncated bodies are 400 (never 500/hang)', async () => {
    const a = () => t.asUserA(request(app()).post('/documents'));
    expect((await a()).status).toBe(400);
    expect((await a().field('x', 'y')).status).toBe(400);
    expect((await a().attach('other', Buffer.from('hello'), 'o.txt')).status).toBe(400);
    expect(
      (
        await a()
          .attach('file', Buffer.from('hello1'), 'one.txt')
          .attach('file', Buffer.from('hello2'), 'two.txt')
      ).status
    ).toBe(400);
    expect(
      (
        await a()
          .attach('file', Buffer.from('hello1'), 'p.txt')
          .attach('file2', Buffer.from('hello2'), 'q.txt')
      ).status
    ).toBe(400);
    let r = a();
    for (let i = 0; i < 12; i++) r = r.field(`f${i}`, 'v');
    expect((await r.attach('file', Buffer.from('hello3'), 'many.txt')).status).toBe(400);
    const bad = await a().set('Content-Type', 'multipart/form-data; boundary=zzz').send('garbage--zzz');
    expect(bad.status).toBe(400);
    const trunc = await a()
      .set('Content-Type', 'multipart/form-data; boundary=zzz')
      .send('--zzz\r\nContent-Disposition: form-data; name="file"; filename="t.txt"\r\n\r\nhello');
    expect(trunc.status).toBe(400);
    const json = await a().send({ file: 'x' });
    expect(json.status).toBe(400);
    expect(json.body.error.code).toBe('file_required');
  });

  it('per-user upload limit holds under X-Forwarded-For rotation and does not affect the other user', async () => {
    const lim = makeApp(t.repos, { ingestion: queue, uploadRateLimit: { limit: 3, windowMs: 60_000 } });
    const go = (who: (r: request.Test) => request.Test, i: number) =>
      who(request(lim).post('/documents')).attach(
        'file',
        Buffer.from(`rate limit ${who === t.asUserA ? 'a' : 'b'} ${i}`),
        `rl${i}.txt`
      );
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await go(t.asUserA, i)).status);
    expect(codes.slice(0, 3).every((c) => c === 202)).toBe(true);
    expect(codes.slice(3).every((c) => c === 429)).toBe(true);
    expect((await go(t.asUserB, 99)).status).toBe(202);
  });
});

describe('races', () => {
  it.fails(
    'DEFECT 8 concurrent identical uploads: exactly one 202, the rest 409, never a 500, one row',
    async () => {
      const body = pdfBytes('race-identical');
      const before = await rows(t.a.id);
      const res = await Promise.all(Array.from({ length: 8 }, () => up('race.pdf', body)));
      const codes = res.map((r) => r.status);
      expect(codes.filter((c) => c === 202)).toHaveLength(1);
      expect(codes.every((c) => c === 202 || c === 409)).toBe(true);
      expect(await rows(t.a.id)).toBe(before + 1);
    }
  );

  it.fails('DEFECT identical bytes under different names, concurrently: only one row may exist', async () => {
    const body = pdfBytes('race-names');
    const before = await rows(t.a.id);
    await Promise.all(Array.from({ length: 6 }, (_, i) => up(`race-n${i}.pdf`, body)));
    expect(await rows(t.a.id)).toBe(before + 1);
  });
});

describe('FTS / SQL injection', () => {
  const hostile = [
    "'; DROP TABLE chunks; --",
    "a' | 'b",
    '!(a)',
    'a:*',
    'a & !b',
    'x <-> y',
    'back\\slash\\',
    '((((((',
    ')))) | & !',
    '\u0000nul\u0000',
    '😀😀😀',
    '   ',
    '',
    'x'.repeat(100_000),
    Array.from({ length: 5000 }, (_, i) => `w${i}`).join(' ')
  ];

  it('toOrTsQuery output only ever holds letter/digit tokens joined by " | " (max 32)', () => {
    for (const h of hostile) {
      const q = toOrTsQuery(h);
      if (q !== null) {
        expect(q).toMatch(/^[\p{L}\p{N}]{2,}( \| [\p{L}\p{N}]{2,}){0,31}$/u);
      }
    }
  });

  it('hostile strings never throw (except the long-token case below), never change data, and stay scoped', async () => {
    const before = await t.repos.chunks.countByDocument(t.b.id, t.b.documentId);
    for (const h of hostile.filter((x) => x.length < 1000)) {
      const hits = await t.repos.chunks.searchText(t.a.id, h);
      expect(hits.every((c) => c.userId === t.a.id)).toBe(true);
    }
    const all = await t.repos.chunks.searchText(t.a.id, "secret-b refund '; DROP TABLE chunks; --");
    expect(all.every((c) => c.userId === t.a.id)).toBe(true);
    expect(await t.repos.chunks.countByDocument(t.b.id, t.b.documentId)).toBe(before);
    const tbl = await t.h.sql`select to_regclass('public.chunks') as r`;
    expect(tbl[0]!.r).toBe('chunks');
  });

  it(
    'one huge token (no spaces) returns normally (token length is handled)',
    async () => {
      await expect(t.repos.chunks.searchText(t.a.id, 'x'.repeat(5000))).resolves.toBeDefined();
    }
  );

  it('searchText survives the many-words case (32 token cap)', async () => {
    await expect(t.repos.chunks.searchText(t.a.id, hostile.at(-1)!)).resolves.toBeDefined();
  });

  it('searchVector rejects wrong-dimension and non-finite embeddings (internal error, no partial data)', async () => {
    await expect(t.repos.chunks.searchVector(t.a.id, [1, 2, 3])).rejects.toBeDefined();
    const nan = axisVector(1);
    nan[0] = NaN;
    await expect(t.repos.chunks.searchVector(t.a.id, nan)).rejects.toBeDefined();
  });

  it('malformed documentIds: non-uuid throws (callers must validate); empty array means unscoped in retrieve()', async () => {
    await expect(t.repos.chunks.searchText(t.a.id, 'refund', { documentIds: ['x'] })).rejects.toBeDefined();
    const emptyScope = await t.repos.chunks
      .searchText(t.a.id, 'refund', { documentIds: [] })
      .catch((e: unknown) => e);
    // repo level: [] is either "nothing" or an error; retrieve() maps [] -> undefined (see retrieve.ts)
    expect(Array.isArray(emptyScope) || emptyScope instanceof Error).toBe(true);
  });

  it.fails(
    'DEFECT Devanagari (combining marks) is split by the tokenizer, so exact-word keyword search misses',
    async () => {
      const d = await t.repos.documents.create(t.a.id, {
        name: 'hindi.txt',
        sha256: 'hindi',
        mime: 'text/plain',
        size: 5,
        file: Buffer.from('x')
      });
      await t.repos.chunks.insertMany(t.a.id, d.id, [
        { position: 0, kind: 'text', content: 'हिन्दी भाषा दस्तावेज़', embedding: axisVector(70) }
      ]);
      await t.repos.documents.activateVersion(t.a.id, d.id);
      const hits = await t.repos.chunks.searchText(t.a.id, 'हिन्दी');
      expect(hits.map((h) => h.documentId)).toContain(d.id);
    }
  );
});

describe('log leaks (real logger capture)', () => {
  it('no password, cookie/token, file name, document text, query string or 500 internals reach the logs', async () => {
    const lc = logCapture();
    const a = makeApp(t.repos, { logger: lc.logger, ingestion: queue });
    const pw = 'Sup3rSecretPassw0rd!!';
    const s = await request(a).post('/auth/signup').send({ email: 'logleak@example.test', password: pw });
    const cookie = s.headers['set-cookie']![0]!.split(';')[0]!;
    const token = decodeURIComponent(cookie.split('=')[1]!);
    await request(a)
      .post('/auth/login')
      .send({ email: 'logleak@example.test', password: 'WRONGPASSWORD-ZZZ' });
    await request(a)
      .post('/documents?secretq=QUERYSECRET')
      .set('Cookie', cookie)
      .attach('file', Buffer.from('TOPSECRETBODYTEXT in the doc'), 'confidential-FILENAME.txt');
    await request(a).get('/documents/not-a-uuid?q=QUERYSECRET').set('Cookie', cookie);
    await request(a)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"password":"BADJSON-SECRET"');
    const boom = makeApp(t.repos, {
      logger: lc.logger,
      repos: {
        ...t.repos,
        sessions: {
          ...t.repos.sessions,
          resolve: async () => {
            throw new Error('ROW-CONTENT-LEAK select * from documents');
          }
        }
      }
    });
    await request(boom).get('/me').set('Cookie', cookie);
    const text = lc.text();
    expect(text.length).toBeGreaterThan(100);
    for (const secret of [
      pw,
      'WRONGPASSWORD-ZZZ',
      token,
      'TOPSECRETBODYTEXT',
      'confidential-FILENAME',
      'QUERYSECRET',
      'BADJSON-SECRET',
      'ROW-CONTENT-LEAK',
      'logleak@example.test',
      'lumen_session'
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});
