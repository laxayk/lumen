import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector
} from 'drizzle-orm/pg-core';

export interface StoredRefusal {
  reason: 'no_relevant_passages' | 'unverified_citations' | 'model_declined';
  threshold?: number;
  closest: Array<{
    documentId: string;
    documentName: string;
    version: number;
    page: number;
    section?: string;
    snippet: string;
    score: number;
  }>;
}

/** Embedding size of multilingual-e5-small (decision D3). */
export const EMBEDDING_DIMENSIONS = 384;

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea'
});

const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector'
});

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: createdAt()
});

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the cookie token, never the token itself. */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)]
);

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    version: integer('version').notNull().default(1),
    isCurrent: boolean('is_current').notNull().default(false),
    status: text('status', { enum: ['processing', 'ready', 'failed'] })
      .notNull()
      .default('processing'),
    error: text('error'),
    sha256: text('sha256').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    pages: integer('pages'),
    /** How many times ingestion has started for this row (crash-loop guard, see the worker). */
    ingestAttempts: integer('ingest_attempts').notNull().default(0),
    /** 1-based pages that yielded no text (null = not known / not applicable). */
    emptyPages: integer('empty_pages').array(),
    /** 1-based pages whose text was partly dropped as unreliable. */
    lowConfidencePages: integer('low_confidence_pages').array(),
    /** Original file (<= 10 MB). Nullable: dropped when a version is superseded. */
    file: bytea('file'),
    summary: text('summary'),
    suggestedQuestions: jsonb('suggested_questions').$type<string[]>(),
    injectionFlags: jsonb('injection_flags').$type<unknown[]>(),
    createdAt: createdAt()
  },
  (t) => [
    index('documents_user_id_idx').on(t.userId),
    index('documents_user_sha256_idx').on(t.userId, t.sha256),
    // The same bytes can exist at most once per user as a live document (in flight or current);
    // failed attempts and superseded versions do not count. Closes the concurrent-upload race.
    uniqueIndex('documents_user_sha256_live_uq')
      .on(t.userId, t.sha256)
      .where(sql`${t.isCurrent} or ${t.status} = 'processing'`),
    unique('documents_user_name_version_uq').on(t.userId, t.name, t.version),
    // target of composite foreign keys that keep child rows owned by the same user
    unique('documents_id_user_uq').on(t.id, t.userId),
    // at most one current version per (user, name), enforced by the database
    uniqueIndex('documents_one_current_per_name_uq')
      .on(t.userId, t.name)
      .where(sql`${t.isCurrent}`),
    check('documents_status_chk', sql`${t.status} in ('processing','ready','failed')`),
    check('documents_size_chk', sql`${t.size} >= 0 and ${t.size} <= 10485760`)
  ]
);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id').notNull(),
    /** Denormalised so every search filters on user_id without a join. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Mirrors documents.is_current; flipped in the same transaction as the document. */
    isCurrent: boolean('is_current').notNull().default(false),
    /** Order of the chunk inside its document. */
    position: integer('position').notNull().default(0),
    page: integer('page'),
    section: text('section'),
    kind: text('kind', { enum: ['text', 'table'] })
      .notNull()
      .default('text'),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /** Generated full-text vector. 'simple' config: documents may be in any language. */
    tsv: tsvector('tsv').generatedAlwaysAs(sql`to_tsvector('simple', content)`)
  },
  (t) => [
    // (document_id, user_id) must match the owning document: a chunk can never belong to another user
    foreignKey({
      name: 'chunks_document_owner_fk',
      columns: [t.documentId, t.userId],
      foreignColumns: [documents.id, documents.userId]
    }).onDelete('cascade'),
    index('chunks_document_id_idx').on(t.documentId),
    index('chunks_user_current_idx').on(t.userId, t.isCurrent),
    index('chunks_embedding_hnsw_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
    index('chunks_tsv_gin_idx').using('gin', t.tsv),
    check('chunks_kind_chk', sql`${t.kind} in ('text','table')`)
  ]
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('Untitled'),
    /** Empty array = ask across all of the user's documents. */
    scopeDocumentIds: uuid('scope_document_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    createdAt: createdAt()
  },
  (t) => [
    index('conversations_user_id_idx').on(t.userId),
    unique('conversations_id_user_uq').on(t.id, t.userId)
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    status: text('status', { enum: ['ok', 'refused', 'removed'] })
      .notNull()
      .default('ok'),
    /** Cleared (empty string) when the answer's source document is deleted. */
    content: text('content').notNull(),
    model: text('model'),
    /** Answer came from the fallback model. */
    degraded: boolean('degraded').notNull().default(false),
    /** Warning banner text (e.g. the aggregation caveat). */
    caveat: text('caveat'),
    /**
     * Refusal details {reason, threshold, closest:[{documentId,documentName,version,page,section,snippet,score}]}.
     * Snippets are document text: documents.delete scrubs entries of the deleted document.
     */
    refusal: jsonb('refusal').$type<StoredRefusal>(),
    createdAt: createdAt()
  },
  (t) => [
    foreignKey({
      name: 'messages_conversation_owner_fk',
      columns: [t.conversationId, t.userId],
      foreignColumns: [conversations.id, conversations.userId]
    }).onDelete('cascade'),
    unique('messages_id_user_uq').on(t.id, t.userId),
    index('messages_conversation_idx').on(t.conversationId, t.createdAt),
    index('messages_user_id_idx').on(t.userId),
    check('messages_role_chk', sql`${t.role} in ('user','assistant')`),
    check('messages_status_chk', sql`${t.status} in ('ok','refused','removed')`)
  ]
);

export const messageCitations = pgTable(
  'message_citations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    messageId: uuid('message_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').notNull(),
    /** SET NULL (not cascade): replacing a version drops its chunks but old answers keep their citation. */
    chunkId: uuid('chunk_id').references(() => chunks.id, { onDelete: 'set null' }),
    docName: text('doc_name').notNull(),
    docVersion: integer('doc_version').notNull(),
    page: integer('page'),
    /** Marker number shown in the answer text as [n]. */
    n: integer('n').notNull().default(1),
    section: text('section'),
    /** Chunk text the quote came from (kept so old answers still highlight after a version swap). */
    passage: text('passage'),
    /** Quoted snippet. Removed with the document (cascade). */
    quote: text('quote').notNull()
  },
  (t) => [
    foreignKey({
      name: 'citations_message_owner_fk',
      columns: [t.messageId, t.userId],
      foreignColumns: [messages.id, messages.userId]
    }).onDelete('cascade'),
    foreignKey({
      name: 'citations_document_owner_fk',
      columns: [t.documentId, t.userId],
      foreignColumns: [documents.id, documents.userId]
    }).onDelete('cascade'),
    index('message_citations_message_idx').on(t.messageId),
    index('message_citations_document_idx').on(t.documentId),
    index('message_citations_user_id_idx').on(t.userId)
  ]
);
