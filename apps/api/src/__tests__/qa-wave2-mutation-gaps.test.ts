/**
 * QA wave 2: tests added because the user_id MUTATION CHECK found filters that no existing test caught.
 * Each test fails if the named filter in repo/ is removed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

const mkDoc = (uid: string, name: string, version: number, tag: string) =>
  t.repos.documents.create(uid, {
    name,
    sha256: `g-${tag}`,
    mime: 'text/plain',
    size: 1,
    file: Buffer.from('x'),
    version
  });

describe('mutation gaps', () => {
  it('documents.listProcessing(userId) returns only that user processing documents', async () => {
    const dA = await mkDoc(t.a.id, 'proc-a.txt', 1, 'pa');
    const dB = await mkDoc(t.b.id, 'proc-b.txt', 1, 'pb');
    const ids = (await t.repos.documents.listProcessing(t.a.id)).map((d) => d.id);
    expect(ids).toContain(dA.id);
    expect(ids).not.toContain(dB.id);
  });

  it('activateVersion newer-version guard ignores ANOTHER user higher version of the same name', async () => {
    await mkDoc(t.b.id, 'guard.txt', 5, 'gb');
    const a1 = await mkDoc(t.a.id, 'guard.txt', 1, 'ga');
    await t.repos.chunks.insertMany(t.a.id, a1.id, [
      { position: 0, kind: 'text', content: 'guard text', embedding: axisVector(80) }
    ]);
    const res = await t.repos.documents.activateVersion(t.a.id, a1.id);
    expect(res?.isCurrent).toBe(true);
  });

  it('conversations.setScope cannot touch another user conversation', async () => {
    const before = await t.repos.conversations.get(t.a.id, t.a.conversationId);
    const bDoc = t.b.documentId;
    expect(await t.repos.conversations.setScope(t.b.id, t.a.conversationId, [bDoc])).toBeUndefined();
    expect((await t.repos.conversations.get(t.a.id, t.a.conversationId))?.scopeDocumentIds).toEqual(
      before?.scopeDocumentIds
    );
  });

  it('citations.addMany: B cannot attach a citation to A message even with B own document', async () => {
    await expect(
      t.repos.citations.addMany(t.b.id, t.a.messageId, [
        { documentId: t.b.documentId, docName: 'x', docVersion: 1, quote: 'q' }
      ])
    ).rejects.toMatchObject({ status: 404 });
    expect(await t.repos.citations.listByMessage(t.a.id, t.a.messageId)).toHaveLength(1);
  });

  it('sessions.deleteAllForUser removes only that user sessions', async () => {
    await t.repos.sessions.deleteAllForUser(t.a.id);
    const bStill = await t.h.sql`select count(*)::int n from sessions where user_id = ${t.b.id}`;
    expect(bStill[0]!.n).toBeGreaterThan(0);
    const aGone = await t.h.sql`select count(*)::int n from sessions where user_id = ${t.a.id}`;
    expect(aGone[0]!.n).toBe(0);
  });

  it('messages.addExchange: foreign conversation 404 and nothing written; foreign scope doc 404', async () => {
    const before = await t.h.sql`select count(*)::int n from messages`;
    await expect(
      t.repos.messages.addExchange(t.b.id, t.a.conversationId, {
        question: 'q',
        assistant: { content: 'a', status: 'ok' },
        citations: []
      })
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      t.repos.messages.addExchange(t.b.id, t.b.conversationId, {
        question: 'q',
        assistant: { content: 'a', status: 'ok' },
        citations: [],
        scopeDocumentIds: [t.a.documentId]
      })
    ).rejects.toMatchObject({ status: 404 });
    expect((await t.h.sql`select count(*)::int n from messages`)[0]!.n).toBe(before[0]!.n);
    expect((await t.repos.conversations.get(t.b.id, t.b.conversationId))?.scopeDocumentIds).not.toContain(
      t.a.documentId
    );
  });

  it('chunks.getWithNeighbours and cosineScores never expose another user chunks', async () => {
    const aChunk = (await t.repos.chunks.listByDocument(t.a.id, t.a.documentId))[0]!;
    expect(await t.repos.chunks.getWithNeighbours(t.b.id, t.a.documentId, aChunk.id)).toBeUndefined();
    const scores = await t.repos.chunks.cosineScores(t.b.id, axisVector(0), [aChunk.id]);
    expect(scores.size).toBe(0);
  });

  it('chunks.replaceForDocument by B on A document is a 404 and A chunks stay', async () => {
    await expect(
      t.repos.chunks.replaceForDocument(t.b.id, t.a.documentId, [
        { position: 0, kind: 'text', content: 'evil', embedding: axisVector(3) }
      ])
    ).rejects.toMatchObject({ status: 404 });
    expect(await t.repos.chunks.countByDocument(t.a.id, t.a.documentId)).toBe(1);
  });
});
