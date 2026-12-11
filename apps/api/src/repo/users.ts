import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { users } from '../db/schema';

export type UserRow = typeof users.$inferSelect;

/**
 * Users are the one table without a user_id column. `findByEmail` and `create` run before
 * a user exists (signup/login) so they cannot take a userId; everything else does.
 */
export function usersRepo(db: Db) {
  return {
    async create(input: { email: string; passwordHash: string }): Promise<UserRow | undefined> {
      const [row] = await db
        .insert(users)
        .values(input)
        .onConflictDoNothing({ target: users.email })
        .returning();
      return row;
    },
    async findByEmail(email: string): Promise<UserRow | undefined> {
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      return row;
    },
    async get(userId: string): Promise<UserRow | undefined> {
      const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      return row;
    }
  };
}
