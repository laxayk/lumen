import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashSessionToken } from '../middleware/session-token';
import { toOrTsQuery } from '../repo';
import { axisVector, createHarness, type Harness } from './helpers/harness';

let t: Harness;
beforeAll(async () => {
  t = await createHarness();
});
afterAll(async () => {
  await t.close();
});

describe('harness self-test', () => {
  it('seeds two distinct users with their own data and sessions', async () => {
    expect(t.a.id).not.toBe(t.b.id);
    const sa = await t.repos.sessions.resolve(hashSessionToken(t.a.token));
    const sb = await t.repos.sessions.resolve(hashSessionToken(t.b.token));
    expect(sa?.id).toBe(t.a.id);
    expect(sb?.id).toBe(t.b.id);
    expect(await t.repos.sessions.resolve(hashSessionToken('forged'))).toBeUndefined();
    expect((await t.repos.documents.list(t.a.id)).map((d) => d.id)).toEqual([t.a.documentId]);
    expect((await t.repos.documents.list(t.b.id)).map((d) => d.id)).toEqual([t.b.documentId]);
  });
  it('stores only the token hash', async () => {
    const rows = await t.h.sql`select id from sessions`;
    expect(rows.map((r) => r.id)).not.toContain(t.a.token);
  });
});

describe('users and sessions', () => {
  it('B cannot delete A session or read A as themself', async () => {
    const hash = hashSessionToken(t.a.token);
    expect(await t.repos.sessions.delete(t.b.id, hash)).toBe(false);
    expect(await t.repos.sessions.resolve(hash)).toBeDefined();
  });
  it('expired sessions do not resolve', async () => {
    await t.repos.sessions.create(t.a.id, hashSessionToken('old'), new Date(Date.now() - 1000));
    expect(await t.repos.sessions.resolve(hashSessionToken('old'))).toBeUndefined();
  });
  it('duplicate email returns undefined instead of throwing', async () => {
    expect(await t.repos.users.create({ email: t.a.email, passwordHash: 'x' })).toBeUndefined();
  });
});

describe('documents: B cannot read or modify A', () => {
  it('get / getFile / update / activateVersion / delete', async () => {
    const r = t.repos.documents;
    expect(await r.get(t.b.id, t.a.documentId)).toBeUndefined();
    expect(await r.getFile(t.b.id, t.a.documentId)).toBeUndefined();
    expect(await r.update(t.b.id, t.a.documentId, { summary: 'hacked' })).toBeUndefined();
    expect(await r.activateVersion(t.b.id, t.a.documentId)).toBeUndefined();
    expect(await r.delete(t.b.id, t.a.documentId)).toBe(false);
    const own = await r.get(t.a.id, t.a.documentId);
    expect(own?.summary).toBeNull();
    expect(own?.isCurrent).toBe(true);
  });
  it('list, findBySha256, findLatestByName, listProcessing never cross users', async () => {
    const r = t.repos.documents;
    expect((await r.list(t.b.id)).every((d) => d.userId === t.b.id)).toBe(true);
    expect(await r.findBySha256(t.b.id, 'sha-a')).toBeUndefined();
    expect(await r.findLatestByName(t.b.id, 'a-report.pdf')).toBeUndefined();
    expect(await r.listProcessing(t.b.id)).toEqual([]);
  });
  it('meta never includes file bytes', async () => {
    const d = await t.repos.documents.get(t.a.id, t.a.documentId);
    expect(d).not.toHaveProperty('file');
  });
});

describe('chunks: B cannot read or modify A', () => {
  it('get / listByDocument / count / deleteByDocument', async () => {
    const r = t.repos.chunks;
    expect(await r.get(t.b.id, t.a.chunkId)).toBeUndefined();
    expect(await r.listByDocument(t.b.id, t.a.documentId)).toEqual([]);
    expect(await r.getWithNeighbours(t.b.id, t.a.documentId, t.a.chunkId)).toBeUndefined();
    expect(await r.getWithNeighbours(t.a.id, t.a.documentId, t.a.chunkId)).toHaveLength(1);
    expect(await r.countByDocument(t.b.id, t.a.documentId)).toBe(0);
    expect(await r.deleteByDocument(t.b.id, t.a.documentId)).toBe(0);
    expect(await r.countByDocument(t.a.id, t.a.documentId)).toBe(1);
  });
  it('insertMany into A document as B is a 404 and writes nothing', async () => {
    await expect(
      t.repos.chunks.insertMany(t.b.id, t.a.documentId, [
        { position: 5, kind: 'text', content: 'planted', embedding: axisVector(2) }
      ])
    ).rejects.toMatchObject({ status: 404 });
    expect(await t.repos.chunks.countByDocument(t.a.id, t.a.documentId)).toBe(1);
  });
  it('vector and keyword search only return the caller own chunks', async () => {
    const r = t.repos.chunks;
    const vecB = await r.searchVector(t.b.id, axisVector(0));
    expect(vecB.every((c) => c.userId === t.b.id)).toBe(true);
    expect(vecB.map((c) => c.content).join()).not.toContain('secret-a');
    const vecA = await r.searchVector(t.a.id, axisVector(0));
    expect(vecA[0]?.id).toBe(t.a.chunkId);
    expect(vecA[0]?.score).toBeCloseTo(1, 5);
    const kwB = await r.searchText(t.b.id, 'refund policy secret-a');
    expect(kwB.map((c) => c.content).join()).not.toContain('secret-a');
    const kwA = await r.searchText(t.a.id, 'what is the refund policy?');
    expect(kwA.map((c) => c.id)).toEqual([t.a.chunkId]);
    // scoping to a foreign document id returns nothing, not the other user's rows
    expect(await r.searchVector(t.b.id, axisVector(0), { documentIds: [t.a.documentId] })).toEqual([]);
    expect(await r.searchText(t.b.id, 'refund', { documentIds: [t.a.documentId] })).toEqual([]);
  });
  it('toOrTsQuery sanitises operators and punctuation', () => {
    expect(toOrTsQuery("a' | b & !c:*")).toBeNull();
    expect(toOrTsQuery('Total für März 2024?')).toBe('total | für | märz | 2024');
  });
});

describe('conversations, messages, citations: B cannot read or modify A', () => {
  it('conversations', async () => {
    const r = t.repos.conversations;
    expect(await r.get(t.b.id, t.a.conversationId)).toBeUndefined();
    expect(await r.rename(t.b.id, t.a.conversationId, 'pwned')).toBeUndefined();
    expect(await r.delete(t.b.id, t.a.conversationId)).toBe(false);
    expect((await r.list(t.b.id)).map((c) => c.id)).not.toContain(t.a.conversationId);
    expect((await r.get(t.a.id, t.a.conversationId))?.title).toBe('a chat');
  });
  it('cannot scope a conversation to a foreign document', async () => {
    await expect(
      t.repos.conversations.create(t.b.id, { scopeDocumentIds: [t.a.documentId] })
    ).rejects.toMatchObject({
      status: 404
    });
  });
  it('messages', async () => {
    const r = t.repos.messages;
    expect(await r.get(t.b.id, t.a.messageId)).toBeUndefined();
    expect(await r.listByConversation(t.b.id, t.a.conversationId)).toEqual([]);
    await expect(r.add(t.b.id, t.a.conversationId, { role: 'user', content: 'x' })).rejects.toMatchObject({
      status: 404
    });
    expect(await r.listByConversation(t.a.id, t.a.conversationId)).toHaveLength(1);
  });
  it('citations', async () => {
    const r = t.repos.citations;
    expect(await r.listByMessage(t.b.id, t.a.messageId)).toEqual([]);
    expect(await r.listByMessages(t.b.id, [t.a.messageId])).toEqual([]);
    await expect(
      r.addMany(t.b.id, t.a.messageId, [
        { documentId: t.a.documentId, docName: 'x', docVersion: 1, quote: 'q' }
      ])
    ).rejects.toMatchObject({ status: 404 });
    const own = t.repos.messages.add(t.b.id, t.b.conversationId, { role: 'assistant', content: 'mine' });
    await expect(
      r.addMany(t.b.id, (await own).id, [
        { documentId: t.a.documentId, docName: 'x', docVersion: 1, quote: 'q' }
      ])
    ).rejects.toMatchObject({ status: 404 });
    expect(await r.listByMessage(t.a.id, t.a.messageId)).toHaveLength(1);
  });
});

describe('versioning and delete (plan 6a)', () => {
  it('activateVersion swaps atomically: old chunks and file gone, old not current', async () => {
    const r = t.repos;
    const v2 = await r.documents.create(t.a.id, {
      name: 'a-report.pdf',
      sha256: 'sha-a2',
      mime: 'application/pdf',
      size: 5,
      file: Buffer.from('v2'),
      version: 2
    });
    await r.chunks.insertMany(t.a.id, v2.id, [
      { position: 0, kind: 'text', content: 'newer refund text', embedding: axisVector(0) }
    ]);
    // not searchable before the swap
    expect((await r.chunks.searchVector(t.a.id, axisVector(0))).map((c) => c.documentId)).toEqual([
      t.a.documentId
    ]);
    await r.documents.activateVersion(t.a.id, v2.id);
    expect((await r.chunks.searchVector(t.a.id, axisVector(0))).map((c) => c.documentId)).toEqual([v2.id]);
    expect(await r.chunks.countByDocument(t.a.id, t.a.documentId)).toBe(0);
    expect(await r.documents.getFile(t.a.id, t.a.documentId)).toBeNull();
    expect((await r.documents.get(t.a.id, t.a.documentId))?.isCurrent).toBe(false);
    // citation to the old chunk survives with chunk_id null
    expect((await r.citations.listByMessage(t.a.id, t.a.messageId))[0]?.chunkId).toBeNull();
  });

  it('delete removes everything derived and scrubs chat, only for the owner', async () => {
    const r = t.repos;
    expect(await r.documents.delete(t.a.id, t.a.documentId)).toBe(true); // also removes v2 (same name)
    const sql = t.h.sql;
    const left = await sql`select
      (select count(*)::int from documents where user_id = ${t.a.id}) docs,
      (select count(*)::int from chunks where user_id = ${t.a.id}) chunks,
      (select count(*)::int from message_citations where user_id = ${t.a.id}) cites`;
    expect(left[0]).toEqual({ docs: 0, chunks: 0, cites: 0 });
    const msg = await r.messages.get(t.a.id, t.a.messageId);
    expect(msg).toMatchObject({ status: 'removed', content: '' });
    const conv = await r.conversations.get(t.a.id, t.a.conversationId);
    expect(conv?.title).toBe('Untitled');
    expect(conv?.scopeDocumentIds).toEqual([]);
    // no document text anywhere in A's chat rows
    const dump = JSON.stringify(await sql`select * from messages where user_id = ${t.a.id}`);
    expect(dump).not.toContain('answer-a');
    // search returns nothing for A; B untouched
    expect(await r.chunks.searchVector(t.a.id, axisVector(0))).toEqual([]);
    expect(await r.chunks.searchText(t.a.id, 'refund')).toEqual([]);
    expect(await r.documents.get(t.b.id, t.b.documentId)).toBeDefined();
    expect((await r.messages.get(t.b.id, t.b.messageId))?.content).toBe('answer-b');
    expect(await r.chunks.countByDocument(t.b.id, t.b.documentId)).toBe(1);
  });
});

// Compile-time check (enforced by `tsc`): calling a repo function without a userId must not type-check.
// Never executed; if the @ts-expect-error lines stop erroring, the signature lost its userId.
export function _typeLevelUserIdIsRequired(r: Harness['repos']): void {
  // @ts-expect-error missing userId
  void r.documents.list();
  // @ts-expect-error missing userId
  void r.chunks.searchText('query');
  // @ts-expect-error missing userId
  void r.conversations.get();
}
