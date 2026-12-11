/**
 * LUM-031 security suite.
 *
 * 1. ROUTE INVENTORY: every route registered in the Express app must be classified. A route with a
 *    path parameter must have an isolation case below; any other route must be on the explicit
 *    allow-list. Adding a route without doing one of the two fails this suite.
 * 2. TABLE-DRIVEN TWO-USER CHECKS: user B calls every id-taking route with user A's real ids.
 *    Each must answer 404 with the SAME body as for a non-existent id (no existence oracle),
 *    and A's data must be byte-for-byte unchanged afterwards.
 * 3. Search/chat leak with near-identical documents, and auth edge cases.
 */
import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { createGuards, DEFAULT_LIMITS } from '../limits';
import { createLogger } from '../logger';
import { hashSessionToken } from '../middleware/session-token';
import { SESSION_COOKIE_NAME } from '@lumen/shared';
import type { ChatRequest, ChatResult } from '../llm/groq';
import { axisVector, createHarness, type Harness } from './helpers/harness';
import { listRoutes } from './helpers/routes';

let t: Harness;
let app: ReturnType<typeof createApp>;
let llmCalls = 0;
const FILE = Buffer.from('attacker supplied replacement text');
const UNKNOWN = '00000000-0000-4000-8000-000000000000';

const llm = {
  async chat(_req: ChatRequest): Promise<ChatResult> {
    llmCalls++;
    return { content: '{"answerable":false,"answer":"","citations":[]}', model: 'm', degraded: false };
  }
};

interface Ids {
  doc: string;
  chunk: string;
  conv: string;
  msg: string;
}
type Call = (ids: Ids) => request.Test;
const asB = (r: request.Test) => t.asUserB(r);

/** Routes that take an id: B calls them with ids (A's, or unknown ones for the oracle comparison). */
const ISOLATION_CASES: Record<string, Call> = {
  'GET /documents/:id': (i) => request(app).get(`/documents/${i.doc}`),
  'DELETE /documents/:id': (i) => request(app).delete(`/documents/${i.doc}`),
  'POST /documents/:id/replace': (i) =>
    request(app).post(`/documents/${i.doc}/replace`).attach('file', FILE, 'attack.txt'),
  'GET /documents/:id/chunks/:chunkId': (i) => request(app).get(`/documents/${i.doc}/chunks/${i.chunk}`),
  'GET /documents/:id/chunks/:chunkId/context': (i) =>
    request(app).get(`/documents/${i.doc}/chunks/${i.chunk}/context`),
  'GET /documents/:id/summary': (i) => request(app).get(`/documents/${i.doc}/summary`),
  'POST /documents/:id/summary/retry': (i) => request(app).post(`/documents/${i.doc}/summary/retry`),
  'DELETE /conversations/:id': (i) => request(app).delete(`/conversations/${i.conv}`),
  'GET /conversations/:id/messages': (i) => request(app).get(`/conversations/${i.conv}/messages`),
  'POST /conversations/:id/messages': (i) =>
    request(app).post(`/conversations/${i.conv}/messages`).send({ content: 'what is in this document?' })
};

/** Routes without an id in the path, with the reason they cannot be an IDOR. */
const NO_ID_ROUTES: Record<string, string> = {
  'GET /health': 'public, no data',
  'POST /auth/signup': 'creates the caller',
  'POST /auth/login': 'authenticates the caller',
  'POST /auth/logout': 'acts on the caller session only',
  'GET /me': 'returns the caller',
  'POST /documents': 'creates for the caller (body ids ignored: see documents-api tests)',
  'GET /documents': 'list filtered by caller (isolation asserted below)',
  'POST /conversations': 'creates for the caller; scope ids validated (see conversations tests)',
  'GET /conversations': 'list filtered by caller (isolation asserted below)'
};

beforeAll(async () => {
  t = await createHarness();
  app = createApp({
    env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
    logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
    checkDb: async () => true,
    repos: t.repos,
    guards: createGuards({ ...DEFAULT_LIMITS, chatPerMin: 1000, ipPerMin: 100000, uploadPerMin: 1000 }),
    llm,
    embedQuery: async () => axisVector(0)
  });
});
afterAll(async () => {
  await t.close();
});

describe('route inventory', () => {
  it('every registered route is classified: id routes have an isolation case, others are allow-listed', () => {
    const routes = listRoutes(app);
    expect(routes.length).toBeGreaterThan(10);
    const unclassified = routes.filter((r) => {
      const hasParam = /:[A-Za-z]/.test(r);
      return hasParam ? !(r in ISOLATION_CASES) : !(r in NO_ID_ROUTES);
    });
    expect(
      unclassified,
      `New route(s) without an isolation case. Add each to ISOLATION_CASES (if it takes an id) or to NO_ID_ROUTES with a reason: ${unclassified.join(', ')}`
    ).toEqual([]);
  });

  it('detects a newly added route that has no isolation case', () => {
    const extra = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
      checkDb: async () => true,
      repos: t.repos
    });
    extra.get('/documents/:id/new-feature', (_req, res) => void res.json({}));
    const added = listRoutes(extra).filter((r) => !(r in ISOLATION_CASES) && !(r in NO_ID_ROUTES));
    expect(added).toEqual(['GET /documents/:id/new-feature']);
  });

  it('has no stale entries: every table row names a real route', () => {
    const routes = new Set(listRoutes(app));
    const stale = [...Object.keys(ISOLATION_CASES), ...Object.keys(NO_ID_ROUTES)].filter(
      (r) => !routes.has(r)
    );
    expect(stale).toEqual([]);
  });
});

async function snapshotOfA(): Promise<string> {
  const s = t.h.sql;
  const rows = await Promise.all([
    s`select id, name, version, is_current, status, summary, sha256, size, md5(file) as f from documents where user_id = ${t.a.id} order by id`,
    s`select id, document_id, position, content, is_current from chunks where user_id = ${t.a.id} order by id`,
    s`select id, title, scope_document_ids from conversations where user_id = ${t.a.id} order by id`,
    s`select id, role, status, content from messages where user_id = ${t.a.id} order by id`,
    s`select id, quote, chunk_id from message_citations where user_id = ${t.a.id} order by id`,
    s`select id from sessions where user_id = ${t.a.id} order by id`
  ]);
  return JSON.stringify(rows);
}

describe('table-driven two-user isolation', () => {
  it('B gets the same 404 for every A id as for an unknown id, and A data is unchanged', async () => {
    const aIds: Ids = {
      doc: t.a.documentId,
      chunk: t.a.chunkId,
      conv: t.a.conversationId,
      msg: t.a.messageId
    };
    const unknown: Ids = { doc: UNKNOWN, chunk: UNKNOWN, conv: UNKNOWN, msg: UNKNOWN };
    const before = await snapshotOfA();
    llmCalls = 0;
    for (const [route, call] of Object.entries(ISOLATION_CASES)) {
      const foreign = await asB(call(aIds));
      const missing = await asB(call(unknown));
      expect(foreign.status, `${route} with A's ids`).toBe(404);
      expect(foreign.body, `${route} must not differ from a missing id`).toEqual(missing.body);
      expect(foreign.body.error.code).toBe('not_found');
    }
    expect(llmCalls).toBe(0);
    expect(await snapshotOfA()).toBe(before);
  });

  it('the owner still succeeds on the same routes (the 404s are not just broken routes)', async () => {
    const own: Ids = {
      doc: t.a.documentId,
      chunk: t.a.chunkId,
      conv: t.a.conversationId,
      msg: t.a.messageId
    };
    for (const route of [
      'GET /documents/:id',
      'GET /documents/:id/chunks/:chunkId',
      'GET /documents/:id/chunks/:chunkId/context',
      'GET /conversations/:id/messages'
    ]) {
      const res = await t.asUserA(ISOLATION_CASES[route]!(own));
      expect(res.status, route).toBe(200);
    }
  });

  it('list endpoints never contain the other user data', async () => {
    const docs = JSON.stringify((await asB(request(app).get('/documents'))).body);
    const convs = JSON.stringify((await asB(request(app).get('/conversations'))).body);
    for (const leak of [t.a.documentId, t.a.conversationId, 'a-report.pdf', 'a chat']) {
      expect(docs).not.toContain(leak);
      expect(convs).not.toContain(leak);
    }
  });

  it('a body or query user id never changes the owner', async () => {
    const res = await asB(
      request(app)
        .post('/conversations?userId=' + t.a.id)
        .send({ userId: t.a.id, user_id: t.a.id })
    );
    expect(res.status).toBe(201);
    const row = await t.h.sql`select user_id from conversations where id = ${res.body.id}`;
    expect(row[0]!.user_id).toBe(t.b.id);
  });
});

describe('search and chat leak with near-identical documents', () => {
  it('B asking about content A also has never cites A document', async () => {
    const text = 'The refund window is thirty days from delivery.';
    const mk = async (userId: string, name: string) => {
      const d = await t.repos.documents.create(userId, {
        name,
        sha256: `leak-${name}`,
        mime: 'text/plain',
        size: 1,
        file: Buffer.from('x')
      });
      await t.repos.chunks.insertMany(userId, d.id, [
        { position: 0, page: 1, kind: 'text', content: text, embedding: axisVector(3) }
      ]);
      await t.repos.documents.activateVersion(userId, d.id);
      return d;
    };
    const aDoc = await mk(t.a.id, 'twin-a.txt');
    const bDoc = await mk(t.b.id, 'twin-b.txt');
    const answering = {
      async chat(req: ChatRequest): Promise<ChatResult> {
        const prompt = req.messages.map((m) => m.content).join('\n');
        const m = prompt.match(/<<<PASSAGE id="([^"]+)"/);
        return {
          content: JSON.stringify({
            answerable: true,
            answer: 'Thirty days.',
            citations: [{ chunkId: m?.[1], quote: 'refund window is thirty days' }]
          }),
          model: 'm',
          degraded: false
        };
      }
    };
    const a2 = createApp({
      env: { WEB_ORIGIN: 'http://localhost:3000', NODE_ENV: 'test' },
      logger: createLogger('silent', new Writable({ write: (_c, _e, cb) => cb() })),
      checkDb: async () => true,
      repos: t.repos,
      guards: createGuards({ ...DEFAULT_LIMITS, chatPerMin: 1000 }),
      llm: answering,
      embedQuery: async () => axisVector(3)
    });
    const conv = await t.asUserB(request(a2).post('/conversations'));
    const res = await t.asUserB(
      request(a2)
        .post(`/conversations/${conv.body.id}/messages`)
        .send({ content: 'What is the refund window?' })
    );
    expect(res.status).toBe(200);
    const cites = res.body.assistantMessage.citations as Array<{ documentId: string }>;
    expect(cites.length).toBe(1);
    expect(cites.every((c) => c.documentId === bDoc.id)).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(aDoc.id);
    // and scoping B's chat to A's document is rejected outright
    const scoped = await t.asUserB(
      request(a2)
        .post(`/conversations/${conv.body.id}/messages`)
        .send({ content: 'q', scopeDocumentIds: [aDoc.id] })
    );
    expect(scoped.status).toBe(404);
  });
});

describe('auth edge cases', () => {
  const cookie = (v: string) => `${SESSION_COOKIE_NAME}=${v}`;
  it('forged, tampered, truncated, hash-as-token and expired cookies are all 401', async () => {
    const real = t.a.token;
    const flipped = real.slice(0, -1) + (real.endsWith('A') ? 'B' : 'A');
    await t.repos.sessions.create(t.a.id, hashSessionToken('sec-expired'), new Date(Date.now() - 1000));
    for (const bad of [
      'forged',
      flipped,
      real.slice(0, 10),
      `${real}x`,
      hashSessionToken(real),
      'sec-expired',
      '',
      encodeURIComponent(`${real}; admin=true`)
    ]) {
      const res = await request(app).get('/documents').set('Cookie', cookie(bad));
      expect(res.status, `cookie "${bad.slice(0, 12)}"`).toBe(401);
    }
    expect((await request(app).get('/documents').set('Authorization', `Bearer ${real}`)).status).toBe(401);
  });

  it('a session cannot be moved to another user by header tricks', async () => {
    const res = await request(app)
      .get('/me')
      .set('Cookie', t.b.cookie)
      .set('X-User-Id', t.a.id)
      .set('X-Forwarded-User', t.a.id);
    expect(res.body.user.id).toBe(t.b.id);
  });

  it('logout kills only that session; the old cookie stops working immediately', async () => {
    const signup = await request(app)
      .post('/auth/signup')
      .send({ email: 'edge@example.test', password: 'a-long-enough-pass' });
    const c = signup.headers['set-cookie']![0]!.split(';')[0]!;
    expect((await request(app).get('/me').set('Cookie', c)).status).toBe(200);
    expect((await request(app).post('/auth/logout').set('Cookie', c)).status).toBe(204);
    expect((await request(app).get('/me').set('Cookie', c)).status).toBe(401);
    expect((await t.asUserA(request(app).get('/me'))).status).toBe(200);
  });
});
