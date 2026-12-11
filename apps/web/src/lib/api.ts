// Thin typed client for the Lumen API. The browser only calls same-origin /api/*
// (Next rewrites it to the Express API), so the httpOnly session cookie stays first-party.
// TODO: swap these local types for the zod schemas in packages/shared once they land.

export type User = { id: string; email: string };
export type AuthResponse = { user: User };
export type ApiErrorBody = { error: { code: string; message: string } };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Present on 429 `rate_limited` responses. */
  readonly retryAfterSeconds?: number;
  /** Present on some 409s: the id of the existing document. */
  readonly documentId?: string;
  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSeconds?: number,
    documentId?: string
  ) {
    super(message);
    this.retryAfterSeconds = retryAfterSeconds;
    this.documentId = documentId;
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function parseErrorBody(status: number, body: unknown): ApiError {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const e = (
      body as {
        error?: { code?: unknown; message?: unknown; retryAfterSeconds?: unknown; documentId?: unknown };
      }
    ).error;
    if (e && typeof e.code === 'string' && typeof e.message === 'string') {
      const retry = typeof e.retryAfterSeconds === 'number' ? e.retryAfterSeconds : undefined;
      return new ApiError(
        status,
        e.code,
        e.message,
        retry,
        typeof e.documentId === 'string' ? e.documentId : undefined
      );
    }
  }
  return new ApiError(status, 'unknown_error', 'Something went wrong. Please try again.');
}

let expiring = false;
/**
 * Any 401 outside the login/signup/logout calls means the session ended mid-use: drop the cookie,
 * then go to the login page (which says so) and come back to the same place afterwards.
 */
function sessionExpired(): void {
  if (expiring || typeof window === 'undefined') return;
  expiring = true;
  const next = window.location.pathname + window.location.search;
  const target = `/login?expired=1${next.startsWith('/app') ? `&next=${encodeURIComponent(next)}` : ''}`;
  void fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
    .catch(() => undefined)
    .finally(() => window.location.assign(target));
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...rest,
      credentials: 'same-origin',
      headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: json !== undefined ? JSON.stringify(json) : rest.body
    });
  } catch {
    throw new ApiError(
      0,
      'network_error',
      'Could not reach the server. Check your connection and try again.'
    );
  }
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (res.status === 401 && !/^\/auth\/(login|signup|logout)$/.test(path)) sessionExpired();
  if (!res.ok) throw parseErrorBody(res.status, body);
  return body as T;
}

export const authApi = {
  signup: (email: string, password: string) =>
    api<AuthResponse>('/auth/signup', { method: 'POST', json: { email, password } }),
  login: (email: string, password: string) =>
    api<AuthResponse>('/auth/login', { method: 'POST', json: { email, password } }),
  logout: () => api<void>('/auth/logout', { method: 'POST' }),
  me: () => api<AuthResponse>('/me')
};
