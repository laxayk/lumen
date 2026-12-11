import 'server-only';
import { cookies } from 'next/headers';
import type { User } from './api';

export const SESSION_COOKIE = 'lumen_session';

/** Server-side session check: asks the API who the cookie belongs to. Returns null when logged out. */
export async function getCurrentUser(): Promise<User | null> {
  const jar = await cookies();
  const session = jar.get(SESSION_COOKIE);
  if (!session) return null;
  const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
  try {
    const res = await fetch(`${apiUrl}/me`, {
      headers: { cookie: `${SESSION_COOKIE}=${session.value}` },
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { user?: User };
    return body.user ?? null;
  } catch {
    return null;
  }
}
