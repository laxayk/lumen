import { and, eq, gt, lte } from 'drizzle-orm';
import type { Db } from '../db/client';
import { sessions, users } from '../db/schema';

/**
 * `resolve` is the session bootstrap: the hashed token IS the credential, so it is the one
 * lookup that cannot take a userId first. It returns the owning user, which becomes the
 * userId for every later call. Tokens are stored hashed; never pass the raw token here.
 */
export function sessionsRepo(db: Db) {
  return {
    async create(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
      await db.insert(sessions).values({ id: tokenHash, userId, expiresAt });
    },
    async resolve(tokenHash: string): Promise<{ id: string; email: string } | undefined> {
      const [row] = await db
        .select({ id: users.id, email: users.email })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.id, tokenHash), gt(sessions.expiresAt, new Date())))
        .limit(1);
      return row;
    },
    async delete(userId: string, tokenHash: string): Promise<boolean> {
      const rows = await db
        .delete(sessions)
        .where(and(eq(sessions.userId, userId), eq(sessions.id, tokenHash)))
        .returning({ id: sessions.id });
      return rows.length > 0;
    },
    async deleteAllForUser(userId: string): Promise<void> {
      await db.delete(sessions).where(eq(sessions.userId, userId));
    },
    /** Housekeeping across all users; deletes only expired rows. */
    async purgeExpired(): Promise<void> {
      await db.delete(sessions).where(lte(sessions.expiresAt, new Date()));
    }
  };
}
