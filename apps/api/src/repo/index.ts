import type { Db } from '../db/client';
import { chunksRepo } from './chunks';
import { citationsRepo } from './citations';
import { conversationsRepo } from './conversations';
import { documentsRepo } from './documents';
import { messagesRepo } from './messages';
import { sessionsRepo } from './sessions';
import { usersRepo } from './users';

/**
 * The only way application code touches the database. Routes never write SQL.
 * Every function takes `userId` as its first argument; the few auth-bootstrap functions
 * that cannot (users.findByEmail/create, sessions.resolve) are documented in their files.
 */
export function createRepos(db: Db) {
  return {
    users: usersRepo(db),
    sessions: sessionsRepo(db),
    documents: documentsRepo(db),
    chunks: chunksRepo(db),
    conversations: conversationsRepo(db),
    messages: messagesRepo(db),
    citations: citationsRepo(db)
  };
}

export type Repos = ReturnType<typeof createRepos>;
export { UniqueConflict } from './documents';
export { SourcesChanged } from './messages';
export type { DocumentMeta, DocumentPatch, NewDocument } from './documents';
export type { ChunkHit, ChunkRow, NewChunk } from './chunks';
export type { ConversationRow } from './conversations';
export type { MessageRow, NewMessage } from './messages';
export type { CitationRow, NewCitation } from './citations';
export type { UserRow } from './users';
export { toOrTsQuery } from './chunks';
