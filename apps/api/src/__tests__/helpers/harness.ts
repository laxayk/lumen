import type { Test } from 'supertest';
import { SESSION_COOKIE_NAME } from '@lumen/shared';
import { generateSessionToken, hashSessionToken } from '../../middleware/session-token';
import { createRepos, type Repos } from '../../repo';
import { EMBEDDING_DIMENSIONS } from '../../db/schema';
import { resetTestDb, type TestDbHandle } from './testdb';

/** Deterministic unit-ish vector pointing mostly along one axis. */
export function axisVector(axis: number, weight = 1): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  v[axis % EMBEDDING_DIMENSIONS] = weight;
  return v;
}

export interface TestUser {
  id: string;
  email: string;
  /** Raw session token (what the cookie holds). */
  token: string;
  cookie: string;
  documentId: string;
  chunkId: string;
  conversationId: string;
  messageId: string;
  citationId: string;
}

export interface Harness {
  h: TestDbHandle;
  repos: Repos;
  a: TestUser;
  b: TestUser;
  /** Attach user A's session cookie to a supertest request. */
  asUserA: (req: Test) => Test;
  asUserB: (req: Test) => Test;
  close: () => Promise<void>;
}

async function seedUser(repos: Repos, label: 'a' | 'b', axis: number): Promise<TestUser> {
  const user = await repos.users.create({
    email: `user-${label}@example.test`,
    passwordHash: 'not-a-real-hash'
  });
  if (!user) throw new Error('seed user failed');
  const token = generateSessionToken();
  await repos.sessions.create(user.id, hashSessionToken(token), new Date(Date.now() + 3_600_000));

  const doc = await repos.documents.create(user.id, {
    name: `${label}-report.pdf`,
    sha256: `sha-${label}`,
    mime: 'application/pdf',
    size: 100,
    file: Buffer.from(`file-of-${label}`)
  });
  await repos.chunks.insertMany(user.id, doc.id, [
    {
      position: 0,
      page: 1,
      kind: 'text',
      content: `secret-${label} refund policy thirty days`,
      embedding: axisVector(axis)
    }
  ]);
  await repos.documents.activateVersion(user.id, doc.id);
  const [chunk] = await repos.chunks.listByDocument(user.id, doc.id);
  const conv = await repos.conversations.create(user.id, {
    title: `${label} chat`,
    scopeDocumentIds: [doc.id]
  });
  const msg = await repos.messages.add(user.id, conv.id, { role: 'assistant', content: `answer-${label}` });
  const [cit] = await repos.citations.addMany(user.id, msg.id, [
    {
      documentId: doc.id,
      chunkId: chunk!.id,
      docName: doc.name,
      docVersion: 1,
      page: 1,
      quote: `quote-${label}`
    }
  ]);
  return {
    id: user.id,
    email: user.email,
    token,
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    documentId: doc.id,
    chunkId: chunk!.id,
    conversationId: conv.id,
    messageId: msg.id,
    citationId: cit!.id
  };
}

/** Fresh migrated test DB with two fully seeded users (document, chunk, chat, citation each). */
export async function createHarness(): Promise<Harness> {
  const h = await resetTestDb();
  const repos = createRepos(h.db);
  const a = await seedUser(repos, 'a', 0);
  const b = await seedUser(repos, 'b', 1);
  return {
    h,
    repos,
    a,
    b,
    asUserA: (req) => req.set('Cookie', a.cookie),
    asUserB: (req) => req.set('Cookie', b.cookie),
    close: () => h.close()
  };
}
