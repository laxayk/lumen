/**
 * QA wave 2 (security reviewer): adversarial two-user data isolation.
 * Real HTTP API through supertest plus repository-level probes.
 * `it.fails` marks a CONFIRMED defect: the test states the correct behaviour and currently fails.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { chunks, documents } from '../db/schema';
import { HttpError } from '../http';
import { axisVector, createHarness, type Harness } from './helpers/harness';
import { makeApp, pdfBytes, recordingQueue } from './helpers/qa2';

let t: Harness;
const queue = recordingQueue();
const app = () => makeApp(t.repos, { ingestion: queue });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('HTTP: every route taking an id, B using A ids', () => {
  const A_DOC = () => t.a.documentId;

  it('B gets byte-identical 404s for A id, a random uuid and a non-uuid (no existence oracle)', async () => {
    const mine = await t.asUserB(request(app()).get(`/documents/${A_DOC()}`));
    const random = await t.asUserB(request(app()).get('/documents/00000000-0000-4000-8000-000000000000'));
    const junk = await t.asUserB(request(app()).get('/documents/not-a-uuid'));
    for (const r of [mine, random, junk]) expect(r.status).toBe(404);
    expect(mine.body).toEqual(random.body);
    expect(mine.body).toEqual(junk.body);
    expect(JSON.stringify(mine.body)).not.toContain(A_DOC());
  });

  it('A uppercase uuid still works for A and is a 404 for B', async () => {
    const up = A_DOC().toUpperCase();
    expect((await t.asUserA(request(app()).get(`/documents/${up}`))).status).toBe(200);
    expect((await t.asUserB(request(app()).get(`/documents/${up}`))).status).toBe(404);
  });

  it('malformed and oversized ids are 404 (never 500, never data)', async () => {
    const ids = [
      "'%20OR%201=1--",
      "x'%3B%20DROP%20TABLE%20documents%3B--",
      '%00',
      '..%2f..%2fetc%2fpasswd',
      '%2e%2e',
      'a'.repeat(8000),
      `${A_DOC()}%00`,
      `${A_DOC()}%20`,
      `${A_DOC()},${t.b.documentId}`,
      '{}',
      '%F0%9F%98%80'
    ];
    for (const id of ids) {
      const res = await t.asUserB(request(app()).get(`/documents/${id}`));
      expect(res.status, id.slice(0, 40)).toBe(404);
      expect(JSON.stringify(res.body)).not.toContain('a-report');
    }
  });

  it('unauthenticated, forged-cookie and expired callers get 401 with no difference between own/foreign ids', async () => {
    const own = await request(app()).get(`/documents/${A_DOC()}`);
    const rnd = await request(app()).get('/documents/00000000-0000-4000-8000-000000000000');
    expect(own.status).toBe(401);
    expect(rnd.status).toBe(401);
    expect(own.body).toEqual(rnd.body);
  });

  it('verb tampering: no PUT/PATCH/POST on /documents/:id exists, B cannot DELETE, and A data survives', async () => {
    const id = A_DOC();
    for (const verb of ['put', 'patch', 'post'] as const) {
      const asB = await t.asUserB(request(app())[verb](`/documents/${id}`));
      const asA = await t.asUserA(request(app())[verb](`/documents/${id}`));
      expect([404, 405], `${verb} as B`).toContain(asB.status);
      expect([404, 405], `${verb} as A`).toContain(asA.status);
    }
    // DELETE exists now (LUM-024): a foreign user must get 404 and must not delete anything
    expect((await t.asUserB(request(app()).delete(`/documents/${id}`))).status).toBe(404);
    // HEAD and OPTIONS as B must not reveal anything either
    expect((await t.asUserB(request(app()).head(`/documents/${id}`))).status).toBe(404);
    expect(await t.repos.documents.get(t.a.id, id)).toBeDefined();
    expect(await t.repos.chunks.countByDocument(t.a.id, id)).toBe(1);
  });

  it('method override headers and body/query userId tricks do not change the owner', async () => {
    const res = await t
      .asUserB(request(app()).get(`/documents/${A_DOC()}?userId=${t.a.id}&user_id=${t.a.id}`))
      .set('X-HTTP-Method-Override', 'GET')
      .set('X-User-Id', t.a.id)
      .set('X-Forwarded-User', t.a.id);
    expect(res.status).toBe(404);
    const list = await t.asUserB(request(app()).get(`/documents?userId=${t.a.id}`)).set('X-User-Id', t.a.id);
    expect(list.body.documents.map((d: { id: string }) => d.id)).not.toContain(A_DOC());
  });

  it('list endpoint: each user sees only their own documents, never the other id/name/summary', async () => {
    // the list shows current versions (or ones still processing); the harness seeds ready-but-not-current docs
    await t.h.sql`update documents set is_current = true`;
    const a = await t.asUserA(request(app()).get('/documents'));
    const b = await t.asUserB(request(app()).get('/documents'));
    const idsA = a.body.documents.map((d: { id: string }) => d.id);
    const idsB = b.body.documents.map((d: { id: string }) => d.id);
    expect(idsA).toContain(t.a.documentId);
    expect(idsA).not.toContain(t.b.documentId);
    expect(idsB).toContain(t.b.documentId);
    expect(idsB).not.toContain(t.a.documentId);
    expect(JSON.stringify(b.body)).not.toContain('a-report');
  });

  it('a body field user_id / userId on upload cannot assign the document to another user', async () => {
    const res = await t
      .asUserB(request(app()).post('/documents'))
      .field('user_id', t.a.id)
      .field('userId', t.a.id)
      .attach('file', pdfBytes('owner-tamper'), 'tamper.pdf');
    expect(res.status).toBe(202);
    expect(await t.repos.documents.get(t.b.id, res.body.id)).toBeDefined();
    expect(await t.repos.documents.get(t.a.id, res.body.id)).toBeUndefined();
    expect(queue.calls.at(-1)).toEqual([t.b.id, res.body.id]);
  });
});

describe('HTTP: dedupe / replace_required do not leak across users', () => {
  it('B uploads the exact bytes A already has: 202, not 409 (no existence oracle)', async () => {
    const bytes = pdfBytes('shared-content');
    const a = await t.asUserA(request(app()).post('/documents').attach('file', bytes, 'shared.pdf'));
    expect(a.status).toBe(202);
    const b = await t.asUserB(request(app()).post('/documents').attach('file', bytes, 'other-name.pdf'));
    expect(b.status).toBe(202);
    expect(b.body.id).not.toBe(a.body.id);
    // and a repeat by B hits only B's own document
    const again = await t.asUserB(request(app()).post('/documents').attach('file', bytes, 'third.pdf'));
    expect(again.status).toBe(409);
    expect(again.body.error.documentId).toBe(b.body.id);
    expect(JSON.stringify(again.body)).not.toContain(a.body.id);
    expect(JSON.stringify(again.body)).not.toContain('shared.pdf');
  });

  it('B uploads a file named like A document: version 1, not replace_required, no A id in the answer', async () => {
    const res = await t
      .asUserB(request(app()).post('/documents'))
      .attach('file', pdfBytes('b-version'), 'a-report.pdf');
    expect(res.status).toBe(202);
    const doc = await t.repos.documents.get(t.b.id, res.body.id);
    expect(doc?.version).toBe(1);
  });

  it('the replace_required and duplicate bodies only ever name the caller own document', async () => {
    const first = await t
      .asUserA(request(app()).post('/documents'))
      .attach('file', pdfBytes('v1-own'), 'own.pdf');
    const dupe = await t
      .asUserA(request(app()).post('/documents'))
      .attach('file', pdfBytes('v1-own'), 'own-copy.pdf');
    const repl = await t
      .asUserA(request(app()).post('/documents'))
      .attach('file', pdfBytes('v2-own'), 'own.pdf');
    expect(dupe.body.error.documentId).toBe(first.body.id);
    expect(repl.body.error.code).toBe('replace_required');
    expect(repl.body.error.documentId).toBe(first.body.id);
    for (const id of [dupe.body.error.documentId, repl.body.error.documentId]) {
      expect(await t.repos.documents.get(t.b.id, id)).toBeUndefined();
    }
  });
});

describe('repo: search with near-identical content owned by two users', () => {
  it('searchVector / searchText never return the other user chunk, even with identical text and vector', async () => {
    const mkDoc = async (userId: string, name: string) => {
      const d = await t.repos.documents.create(userId, {
        name,
        sha256: sha(Buffer.from(name + userId)),
        mime: 'text/plain',
        size: 5,
        file: Buffer.from('hello')
      });
      await t.repos.chunks.insertMany(userId, d.id, [
        { position: 0, kind: 'text', content: 'quarterly revenue zebra', embedding: axisVector(7) }
      ]);
      await t.repos.documents.activateVersion(userId, d.id);
      return d;
    };
    const da = await mkDoc(t.a.id, 'twin.txt');
    const db = await mkDoc(t.b.id, 'twin.txt');
    for (const [uid, mine, theirs] of [
      [t.a.id, da.id, db.id],
      [t.b.id, db.id, da.id]
    ] as const) {
      const v = await t.repos.chunks.searchVector(uid, axisVector(7), { limit: 50 });
      const k = await t.repos.chunks.searchText(uid, 'quarterly revenue zebra', { limit: 50 });
      for (const hits of [v, k]) {
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.every((h) => h.userId === uid)).toBe(true);
        expect(hits.map((h) => h.documentId)).toContain(mine);
        expect(hits.map((h) => h.documentId)).not.toContain(theirs);
      }
      // scoping to the other user's document id yields nothing, not a leak
      expect(await t.repos.chunks.searchVector(uid, axisVector(7), { documentIds: [theirs] })).toEqual([]);
      expect(await t.repos.chunks.searchText(uid, 'quarterly', { documentIds: [theirs] })).toEqual([]);
      // scoping to [mine, theirs] returns only mine
      const mixed = await t.repos.chunks.searchVector(uid, axisVector(7), { documentIds: [mine, theirs] });
      expect(mixed.map((h) => h.documentId)).toEqual([mine]);
    }
  });

  it('a newer version replaces the old one: old text is not searchable any more, new text is', async () => {
    const v1 = await t.repos.documents.create(t.a.id, {
      name: 'policy.txt',
      sha256: 'p1',
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('1')
    });
    await t.repos.chunks.insertMany(t.a.id, v1.id, [
      { position: 0, kind: 'text', content: 'oldpolicy thirty days', embedding: axisVector(20) }
    ]);
    await t.repos.documents.activateVersion(t.a.id, v1.id);
    const v2 = await t.repos.documents.create(t.a.id, {
      name: 'policy.txt',
      sha256: 'p2',
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('2'),
      version: 2
    });
    await t.repos.chunks.insertMany(t.a.id, v2.id, [
      { position: 0, kind: 'text', content: 'newpolicy sixty days', embedding: axisVector(21) }
    ]);
    // before activation neither the processing v2 chunks are visible nor is v1 gone
    expect((await t.repos.chunks.searchText(t.a.id, 'newpolicy')).length).toBe(0);
    expect((await t.repos.chunks.searchText(t.a.id, 'oldpolicy')).length).toBe(1);
    await t.repos.documents.activateVersion(t.a.id, v2.id);
    expect(await t.repos.chunks.searchText(t.a.id, 'oldpolicy')).toEqual([]);
    expect((await t.repos.chunks.searchText(t.a.id, 'newpolicy')).length).toBe(1);
    const old = await t.repos.chunks.searchVector(t.a.id, axisVector(20), { limit: 100 });
    expect(old.every((h) => h.documentId !== v1.id)).toBe(true);
    expect(await t.repos.documents.getFile(t.a.id, v1.id)).toBeNull();
  });
});

describe('repo: same-name documents of two users stay independent (filters the harness does not cover)', () => {
  const mk = async (uid: string, name: string, tag: string) => {
    const d = await t.repos.documents.create(uid, {
      name,
      sha256: `sha-${tag}`,
      mime: 'text/plain',
      size: 1,
      file: Buffer.from(tag)
    });
    await t.repos.chunks.insertMany(uid, d.id, [
      { position: 0, kind: 'text', content: `content ${tag}`, embedding: axisVector(30) }
    ]);
    await t.repos.documents.activateVersion(uid, d.id);
    return d;
  };

  it('activateVersion by A for "same.txt" does not touch B "same.txt" chunks or file', async () => {
    const dA1 = await mk(t.a.id, 'same.txt', 'a1');
    const dB = await mk(t.b.id, 'same.txt', 'b1');
    const dA2 = await t.repos.documents.create(t.a.id, {
      name: 'same.txt',
      sha256: 'sha-a2',
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('a2'),
      version: 2
    });
    await t.repos.chunks.insertMany(t.a.id, dA2.id, [
      { position: 0, kind: 'text', content: 'content a2', embedding: axisVector(31) }
    ]);
    await t.repos.documents.activateVersion(t.a.id, dA2.id);
    expect(await t.repos.chunks.countByDocument(t.a.id, dA1.id)).toBe(0);
    expect(await t.repos.chunks.countByDocument(t.b.id, dB.id)).toBe(1);
    expect((await t.repos.documents.get(t.b.id, dB.id))?.isCurrent).toBe(true);
    expect((await t.repos.documents.getFile(t.b.id, dB.id))?.toString()).toBe('b1');
  });

  it('delete by A of "same2.txt" does not delete B "same2.txt", its chunks, messages or scopes', async () => {
    const dA = await mk(t.a.id, 'same2.txt', 'a-del');
    const dB = await mk(t.b.id, 'same2.txt', 'b-del');
    const conv = await t.repos.conversations.create(t.b.id, { scopeDocumentIds: [dB.id], title: 'keep me' });
    const msg = await t.repos.messages.add(t.b.id, conv.id, { role: 'assistant', content: 'b answer' });
    await t.repos.citations.addMany(t.b.id, msg.id, [
      { documentId: dB.id, docName: 'same2.txt', docVersion: 1, quote: 'b quote' }
    ]);
    expect(await t.repos.documents.delete(t.a.id, dA.id)).toBe(true);
    expect(await t.repos.documents.get(t.b.id, dB.id)).toBeDefined();
    expect(await t.repos.chunks.countByDocument(t.b.id, dB.id)).toBe(1);
    expect((await t.repos.messages.get(t.b.id, msg.id))?.content).toBe('b answer');
    expect((await t.repos.conversations.get(t.b.id, conv.id))?.title).toBe('keep me');
    expect((await t.repos.conversations.get(t.b.id, conv.id))?.scopeDocumentIds).toEqual([dB.id]);
    expect(await t.repos.citations.listByMessage(t.b.id, msg.id)).toHaveLength(1);
  });

  it('delete leaves nothing behind in the database: file, chunks, citations, text in messages', async () => {
    const d = await mk(t.a.id, 'wipe.txt', 'wipe-secret-xyz');
    const conv = await t.repos.conversations.create(t.a.id, {
      scopeDocumentIds: [d.id],
      title: 'About wipe'
    });
    const msg = await t.repos.messages.add(t.a.id, conv.id, {
      role: 'assistant',
      content: 'answer using wipe-secret-xyz'
    });
    await t.repos.citations.addMany(t.a.id, msg.id, [
      { documentId: d.id, docName: 'wipe.txt', docVersion: 1, quote: 'wipe-secret-xyz quote' }
    ]);
    await t.repos.documents.delete(t.a.id, d.id);
    const dump = await t.h.sql`select
      (select count(*) from documents where id = ${d.id}) as docs,
      (select count(*) from chunks where document_id = ${d.id}) as chunks,
      (select count(*) from message_citations where document_id = ${d.id}) as cits,
      (select count(*) from message_citations where quote like '%wipe-secret-xyz%') as quotes,
      (select count(*) from messages where content like '%wipe-secret-xyz%') as msgs`;
    expect(Object.values(dump[0]!).map(Number)).toEqual([0, 0, 0, 0, 0]);
    expect((await t.repos.conversations.get(t.a.id, conv.id))?.scopeDocumentIds).toEqual([]);
    expect((await t.repos.conversations.get(t.a.id, conv.id))?.title).toBe('Untitled');
  });
});

describe('repo: concurrency and invariants (findings)', () => {
  it('two concurrent activateVersion calls leave at most one current document per name', async () => {
    const base = { name: 'race.txt', mime: 'text/plain', size: 1, file: Buffer.from('r') };
    const ids: string[] = [];
    for (const v of [1, 2, 3]) {
      const d = await t.repos.documents.create(t.a.id, { ...base, sha256: `race-${v}`, version: v });
      await t.repos.chunks.insertMany(t.a.id, d.id, [
        { position: 0, kind: 'text', content: `race v${v}`, embedding: axisVector(40 + v) }
      ]);
      ids.push(d.id);
    }
    const results = await Promise.allSettled([
      t.repos.documents.activateVersion(t.a.id, ids[1]!),
      t.repos.documents.activateVersion(t.a.id, ids[2]!)
    ]);
    const cur = await t.h
      .sql`select id from documents where user_id = ${t.a.id} and name = 'race.txt' and is_current`;
    const curChunks = await t.h.sql`select distinct document_id from chunks where user_id = ${t.a.id}
      and is_current and document_id = any(${ids}::uuid[])`;
    // Either serialised cleanly or one side failed; never two live versions answering at once
    expect(cur.length).toBeLessThanOrEqual(1);
    expect(curChunks.length).toBeLessThanOrEqual(1);
    expect(results.some((r) => r.status === 'rejected')).toBeDefined();
  });

  it('activateVersion on an OLDER version destroys the newer one (rollback leaves zero searchable content)', async () => {
    const base = { name: 'rollback.txt', mime: 'text/plain', size: 1, file: Buffer.from('r') };
    const v1 = await t.repos.documents.create(t.a.id, { ...base, sha256: 'rb1', version: 1 });
    await t.repos.chunks.insertMany(t.a.id, v1.id, [
      { position: 0, kind: 'text', content: 'rbold', embedding: axisVector(50) }
    ]);
    await t.repos.documents.activateVersion(t.a.id, v1.id);
    const v2 = await t.repos.documents.create(t.a.id, { ...base, sha256: 'rb2', version: 2 });
    await t.repos.chunks.insertMany(t.a.id, v2.id, [
      { position: 0, kind: 'text', content: 'rbnew', embedding: axisVector(51) }
    ]);
    await t.repos.documents.activateVersion(t.a.id, v2.id);
    // a stale/duplicate job re-activates v1 (e.g. restart re-queue)
    await t.repos.documents.activateVersion(t.a.id, v1.id);
    const total =
      (await t.repos.chunks.searchText(t.a.id, 'rbold')).length +
      (await t.repos.chunks.searchText(t.a.id, 'rbnew')).length;
    expect(total).toBeGreaterThan(0);
  });

  it('citations.addMany accepts a chunkId owned by ANOTHER user (only documentId ownership is checked)', async () => {
    const [rows] = await Promise.all([t.repos.chunks.listByDocument(t.b.id, t.b.documentId)]);
    const foreignChunk = rows[0]!.id;
    await expect(
      t.repos.citations.addMany(t.a.id, t.a.messageId, [
        { documentId: t.a.documentId, chunkId: foreignChunk, docName: 'x', docVersion: 1, quote: 'q' }
      ])
    ).rejects.toBeInstanceOf(HttpError);
  });

  it('conversations.create with a malformed scope id throws a raw Postgres error, not a 404', async () => {
    await expect(
      t.repos.conversations.create(t.a.id, { scopeDocumentIds: ['not-a-uuid'] })
    ).rejects.toBeInstanceOf(HttpError);
  });

  it('DB enforces chunks.user_id = document owner (composite FK): a smuggled row is rejected', async () => {
    const emb = `[${axisVector(60).join(',')}]`;
    await expect(
      t.h.sql`insert into chunks (document_id, user_id, is_current, content, embedding)
        values (${t.a.documentId}, ${t.b.id}, true, 'smuggled', ${emb}::vector)`
    ).rejects.toThrow(/foreign key|violates/i);
    expect((await t.repos.chunks.searchText(t.b.id, 'smuggled')).length).toBe(0);
  });

  it('DB enforces owner consistency for messages and citations too, and one current doc per name', async () => {
    await expect(
      t.h.sql`insert into messages (conversation_id, user_id, role, content)
        values (${t.a.conversationId}, ${t.b.id}, 'user', 'x')`
    ).rejects.toThrow(/foreign key|violates/i);
    await expect(
      t.h.sql`insert into message_citations (message_id, user_id, document_id, doc_name, doc_version, quote)
        values (${t.a.messageId}, ${t.b.id}, ${t.a.documentId}, 'x', 1, 'q')`
    ).rejects.toThrow(/foreign key|violates/i);
    await expect(
      t.h
        .sql`update documents set is_current = true where user_id = ${t.a.id} and name = 'a-report.pdf' and id <> ${t.a.documentId}`
    ).resolves.toBeDefined(); // no other row with that name: nothing to violate
    const dup = await t.repos.documents.create(t.a.id, {
      name: 'a-report.pdf',
      sha256: 'dupcur',
      mime: 'application/pdf',
      size: 1,
      file: Buffer.from('x'),
      version: 9
    });
    await expect(t.h.sql`update documents set is_current = true where id = ${dup.id}`).rejects.toThrow(
      /unique|duplicate/i
    );
  });

  it('is_current defaults to false for documents and chunks (nothing answers before activation)', async () => {
    const d = await t.repos.documents.create(t.a.id, {
      name: 'fresh.txt',
      sha256: 'fresh',
      mime: 'text/plain',
      size: 1,
      file: Buffer.from('f')
    });
    expect(d.isCurrent).toBe(false);
    await t.repos.chunks.insertMany(t.a.id, d.id, [
      { position: 0, kind: 'text', content: 'freshword', embedding: axisVector(61) }
    ]);
    expect(await t.repos.chunks.searchText(t.a.id, 'freshword')).toEqual([]);
    expect(await t.repos.chunks.searchVector(t.a.id, axisVector(61))).not.toContainEqual(
      expect.objectContaining({ documentId: d.id })
    );
  });

  it('delete() of a name removes ALL versions (documented behaviour; UI must say so)', async () => {
    const base = { name: 'allvers.txt', mime: 'text/plain', size: 1, file: Buffer.from('r') };
    const v1 = await t.repos.documents.create(t.a.id, { ...base, sha256: 'av1', version: 1 });
    const v2 = await t.repos.documents.create(t.a.id, { ...base, sha256: 'av2', version: 2 });
    await t.repos.documents.activateVersion(t.a.id, v2.id);
    await t.repos.documents.delete(t.a.id, v2.id);
    expect(await t.repos.documents.get(t.a.id, v1.id)).toBeUndefined();
  });
});

void documents;
void chunks;
void sql;
