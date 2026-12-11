import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { chunks, documents, messageCitations, messages, conversations, users } from '../db/schema';
import { resetTestDb, type TestDbHandle } from './helpers/testdb';

let h: TestDbHandle;
beforeAll(async () => {
  h = await resetTestDb();
});
afterAll(async () => {
  await h.close();
});

const vec = (x: number) => Array.from({ length: 384 }, (_, i) => (i === 0 ? x : 0));

describe('migrations', () => {
  it('create all tables, the vector extension and the HNSW / GIN indexes', async () => {
    const tables = await h.sql<
      { tablename: string }[]
    >`select tablename from pg_tables where schemaname = 'public'`;
    expect(tables.map((t) => t.tablename).sort()).toEqual(
      ['chunks', 'conversations', 'documents', 'message_citations', 'messages', 'sessions', 'users'].sort()
    );
    const ext = await h.sql`select 1 from pg_extension where extname = 'vector'`;
    expect(ext).toHaveLength(1);
    const idx = await h.sql<{ indexname: string; indexdef: string }[]>`
      select indexname, indexdef from pg_indexes where tablename = 'chunks'`;
    const hnsw = idx.find((i) => i.indexname === 'chunks_embedding_hnsw_idx');
    const gin = idx.find((i) => i.indexname === 'chunks_tsv_gin_idx');
    expect(hnsw?.indexdef).toMatch(/USING hnsw .*vector_cosine_ops/);
    expect(gin?.indexdef).toMatch(/USING gin/);
  });

  it('are idempotent when re-run', async () => {
    const before = await h.sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    await runMigrations(h.url);
    await runMigrations(h.url);
    const after = await h.sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(after[0]?.n).toBe(before[0]?.n);
  });
});

describe('cascades', () => {
  it('deleting a document removes its chunks and citations (messages stay)', async () => {
    const [u] = await h.db.insert(users).values({ email: 'a@example.com', passwordHash: 'x' }).returning();
    const [d] = await h.db
      .insert(documents)
      .values({
        userId: u!.id,
        name: 'a.pdf',
        sha256: 'h',
        mime: 'application/pdf',
        size: 10,
        isCurrent: true
      })
      .returning();
    const [c] = await h.db
      .insert(chunks)
      .values({ documentId: d!.id, userId: u!.id, content: 'hello world', embedding: vec(1) })
      .returning();
    const [conv] = await h.db.insert(conversations).values({ userId: u!.id }).returning();
    const [m] = await h.db
      .insert(messages)
      .values({ conversationId: conv!.id, userId: u!.id, role: 'assistant', content: 'answer' })
      .returning();
    await h.db.insert(messageCitations).values({
      messageId: m!.id,
      userId: u!.id,
      documentId: d!.id,
      chunkId: c!.id,
      docName: 'a.pdf',
      docVersion: 1,
      quote: 'hello'
    });

    // generated tsvector is populated and searchable
    const hit = await h.sql`select 1 from chunks where tsv @@ plainto_tsquery('simple', 'hello')`;
    expect(hit).toHaveLength(1);

    await h.sql`delete from documents where id = ${d!.id}`;
    const counts = await h.sql`select
      (select count(*)::int from chunks) as chunks,
      (select count(*)::int from message_citations) as cites,
      (select count(*)::int from messages) as msgs`;
    expect(counts[0]).toEqual({ chunks: 0, cites: 0, msgs: 1 });
  });

  it('deleting a chunk alone keeps the citation (version replacement) with chunk_id null', async () => {
    const [u] = await h.db.insert(users).values({ email: 'b@example.com', passwordHash: 'x' }).returning();
    const [d] = await h.db
      .insert(documents)
      .values({ userId: u!.id, name: 'b.pdf', sha256: 'h2', mime: 'application/pdf', size: 10 })
      .returning();
    const [c] = await h.db
      .insert(chunks)
      .values({ documentId: d!.id, userId: u!.id, content: 'x', embedding: vec(1) })
      .returning();
    const [conv] = await h.db.insert(conversations).values({ userId: u!.id }).returning();
    const [m] = await h.db
      .insert(messages)
      .values({ conversationId: conv!.id, userId: u!.id, role: 'assistant', content: 'a' })
      .returning();
    await h.db
      .insert(messageCitations)
      .values({
        messageId: m!.id,
        userId: u!.id,
        documentId: d!.id,
        chunkId: c!.id,
        docName: 'b',
        docVersion: 1,
        quote: 'q'
      });
    await h.sql`delete from chunks where id = ${c!.id}`;
    const rows = await h.sql`select chunk_id from message_citations where user_id = ${u!.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.chunk_id).toBeNull();
  });

  it('deleting a user removes all of their data', async () => {
    await h.sql`delete from users`;
    const c =
      await h.sql`select (select count(*)::int from documents) d, (select count(*)::int from messages) m, (select count(*)::int from conversations) c`;
    expect(c[0]).toEqual({ d: 0, m: 0, c: 0 });
  });

  it('rejects wrong embedding dimensions', async () => {
    const [u] = await h.db.insert(users).values({ email: 'c@example.com', passwordHash: 'x' }).returning();
    const [d] = await h.db
      .insert(documents)
      .values({ userId: u!.id, name: 'c.pdf', sha256: 'h3', mime: 'application/pdf', size: 1 })
      .returning();
    await expect(
      h.db.insert(chunks).values({ documentId: d!.id, userId: u!.id, content: 'x', embedding: [1, 2, 3] })
    ).rejects.toThrow();
  });
});
