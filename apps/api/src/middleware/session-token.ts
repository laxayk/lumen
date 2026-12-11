import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random token handed to the browser in the cookie. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** What is stored in sessions.id: the database never holds a usable token. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
