import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { retrieve } from '../rag/retrieve';
import type { IngestionQueue } from '../jobs/ingestion-queue';
import { createLogger } from '../logger';
import { axisVector, createHarness, type Harness } from './helpers/harness';

const SECRET = 'ZEBRAQUOKKA-7731';
let t: Harness;
const cancelled: string[] = [];
const queue: IngestionQueue = {
  enqueue() {},
  cancel: (_u, d) => void cancelled.push(d)
};
const app = () =>
  createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
    checkDb: async () => true,
    repos: t.repos,
    ingestion: queue
  });

beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('DELETE /documents/:id', () => {
  it('requires auth; foreign and unknown ids are 404 and leave the document untouched', async () => {
    const a = app();
    expect((await request(a).delete(`/documents/${t.a.documentId}`)).status).toBe(401);
    const foreign = await t.asUserB(request(a).delete(`/documents/${t.a.documentId}`));
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe('not_found');
    expect((await t.asUserB(request(a).delete('/documents/not-a-uuid'))).status).toBe(404);
    expect(await t.repos.documents.get(t.a.id, t.a.documentId)).toBeDefined();
    expect(await t.repos.chunks.countByDocument(t.a.id, t.a.documentId)).toBe(1);
    expect(cancelled).toEqual([]);
  });

  it('post-delete leak test: search empty, no rows, no document text in chat, titles reset', async () => {
    const r = t.repos;
    const doc = await r.documents.create(t.a.id, {
      name: 'secret.pdf',
      sha256: 'leak-sha',
      mime: 'application/pdf',
      size: 10,
      file: Buffer.from(`file bytes ${SECRET}`)
    });
    await r.documents.update(t.a.id, doc.id, {
      summary: `Summary mentions ${SECRET}`,
      suggestedQuestions: [`What is ${SECRET}?`]
    });
    await r.chunks.insertMany(t.a.id, doc.id, [
      {
        position: 0,
        page: 1,
        kind: 'text',
        content: `The code word is ${SECRET}.`,
        embedding: axisVector(33)
      }
    ]);
    await r.documents.activateVersion(t.a.id, doc.id);
    const [chunk] = await r.chunks.listByDocument(t.a.id, doc.id);

    const conv = await r.conversations.create(t.a.id, {
      title: `About ${SECRET}`,
      scopeDocumentIds: [doc.id]
    });
    const q = await r.messages.add(t.a.id, conv.id, { role: 'user', content: 'What is the code word?' });
    const answers = [];
    for (let i = 0; i < 3; i++) {
      const m = await r.messages.add(t.a.id, conv.id, {
        role: 'assistant',
        content: `It is ${SECRET} (answer ${i}).`
      });
      await r.citations.addMany(t.a.id, m.id, [
        {
          documentId: doc.id,
          chunkId: chunk!.id,
          docName: 'secret.pdf',
          docVersion: 1,
          page: 1,
          quote: SECRET
        }
      ]);
      answers.push(m.id);
    }
    // an answer citing this document AND another one is scrubbed too
    const mixed = await r.messages.add(t.a.id, conv.id, { role: 'assistant', content: `Mixed: ${SECRET}` });
    await r.citations.addMany(t.a.id, mixed.id, [
      { documentId: doc.id, docName: 'secret.pdf', docVersion: 1, quote: SECRET },
      { documentId: t.a.documentId, docName: 'a-report.pdf', docVersion: 1, quote: 'quote-a' }
    ]);
    // an answer that cites only the other document survives
    const keep = await r.messages.add(t.a.id, conv.id, {
      role: 'assistant',
      content: 'answer from the other doc'
    });
    await r.citations.addMany(t.a.id, keep.id, [
      { documentId: t.a.documentId, docName: 'a-report.pdf', docVersion: 1, quote: 'quote-a' }
    ]);

    // before: found
    const embed = async () => axisVector(33);
    expect((await retrieve(r, embed, t.a.id, SECRET)).some((h) => h.documentId === doc.id)).toBe(true);

    const res = await t.asUserA(request(app()).delete(`/documents/${doc.id}`));
    expect(res.status).toBe(204);
    expect(cancelled).toContain(doc.id);

    // search returns nothing from it
    const afterHits = await retrieve(r, embed, t.a.id, SECRET);
    expect(afterHits.some((h) => h.documentId === doc.id || h.text.includes(SECRET))).toBe(false);
    expect(await r.chunks.searchText(t.a.id, SECRET)).toEqual([]);
    expect(await r.chunks.searchVector(t.a.id, axisVector(33))).not.toContainEqual(
      expect.objectContaining({ documentId: doc.id })
    );

    // no rows reference it
    const sql = t.h.sql;
    const rows = await sql`select
      (select count(*)::int from documents where id = ${doc.id}) docs,
      (select count(*)::int from chunks where document_id = ${doc.id}) chunks,
      (select count(*)::int from message_citations where document_id = ${doc.id}) cites`;
    expect(rows[0]).toEqual({ docs: 0, chunks: 0, cites: 0 });

    // no trace of the secret text in ANY table of the database
    for (const table of [
      'users',
      'sessions',
      'documents',
      'chunks',
      'conversations',
      'messages',
      'message_citations'
    ]) {
      const dump = JSON.stringify(await sql.unsafe(`select * from ${table}`));
      expect(dump, table).not.toContain(SECRET);
    }

    // chat history: answers removed, others intact, title reset, scope cleaned
    for (const id of [...answers, mixed.id]) {
      expect(await r.messages.get(t.a.id, id)).toMatchObject({ status: 'removed', content: '' });
    }
    expect((await r.messages.get(t.a.id, keep.id))?.content).toBe('answer from the other doc');
    expect((await r.messages.get(t.a.id, q.id))?.content).toBe('What is the code word?');
    const after = await r.conversations.get(t.a.id, conv.id);
    expect(after?.title).toBe('Untitled');
    expect(after?.scopeDocumentIds).toEqual([]);

    // other user untouched, second delete is 404
    expect(await r.documents.get(t.b.id, t.b.documentId)).toBeDefined();
    expect((await t.asUserA(request(app()).delete(`/documents/${doc.id}`))).status).toBe(404);
  });

  it('deleting cancels jobs for every version of the document name', async () => {
    cancelled.length = 0;
    const mk = (version: number) =>
      t.repos.documents.create(t.b.id, {
        name: 'multi.pdf',
        sha256: `multi-${version}`,
        mime: 'application/pdf',
        size: 1,
        file: Buffer.from('x'),
        version
      });
    const v1 = await mk(1);
    const v2 = await mk(2);
    const res = await t.asUserB(request(app()).delete(`/documents/${v2.id}`));
    expect(res.status).toBe(204);
    expect(cancelled.sort()).toEqual([v1.id, v2.id].sort());
    expect(await t.repos.documents.get(t.b.id, v1.id)).toBeUndefined();
  });
});
