import postgres from 'postgres';

export type Sql = ReturnType<typeof postgres>;

export function createSql(databaseUrl: string): Sql {
  return postgres(databaseUrl, { max: 10, connect_timeout: 5, onnotice: () => {} });
}

/** Resolves true when `select 1` works within the timeout; never throws. */
export async function pingDb(sql: Sql, timeoutMs = 2000): Promise<boolean> {
  try {
    await Promise.race([
      sql`select 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs).unref())
    ]);
    return true;
  } catch {
    return false;
  }
}
