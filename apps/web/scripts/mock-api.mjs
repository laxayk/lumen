/* global process, URL, console */
// Tiny stand-in for the Express API (contract only) so the web app can be developed and tested alone.
// Usage: PORT=4010 node scripts/mock-api.mjs   then   API_URL=http://localhost:4010 npm run dev -w @lumen/web
// In-memory, no persistence. NOT part of the product.
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';

const port = Number(process.env.PORT ?? 4010);
const users = new Map(); // email -> { id, email, password }
const sessions = new Map(); // token -> user

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
};
const err = (res, status, code, message) => send(res, status, { error: { code, message } });
const readJson = (req) =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve(null);
      }
    });
  });
const sessionOf = (req) => {
  const m = /(?:^|;\s*)lumen_session=([^;]+)/.exec(req.headers.cookie ?? '');
  return m ? sessions.get(m[1]) : undefined;
};
const startSession = (res, status, user) => {
  const token = randomBytes(24).toString('hex');
  sessions.set(token, user);
  send(
    res,
    status,
    { user: { id: user.id, email: user.email } },
    {
      'set-cookie': `lumen_session=${token}; HttpOnly; Path=/; SameSite=Lax`
    }
  );
};

createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://x');
  if (req.method === 'GET' && pathname === '/health') return send(res, 200, { status: 'ok', db: 'up' });
  if (req.method === 'POST' && pathname === '/_size') {
    // Test helper: reports how many body bytes arrived (proves the /api rewrite does not truncate uploads).
    let n = 0;
    req.on('data', (c) => (n += c.length));
    req.on('end', () => send(res, 200, { bytes: n }));
    return;
  }
  if (req.method === 'GET' && pathname === '/me') {
    const u = sessionOf(req);
    return u
      ? send(res, 200, { user: { id: u.id, email: u.email } })
      : err(res, 401, 'unauthorized', 'Not logged in.');
  }
  if (req.method === 'POST' && pathname === '/auth/logout') {
    const m = /(?:^|;\s*)lumen_session=([^;]+)/.exec(req.headers.cookie ?? '');
    if (m) sessions.delete(m[1]);
    return send(res, 204, undefined, {
      'set-cookie': 'lumen_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'
    });
  }
  if (req.method === 'POST' && (pathname === '/auth/signup' || pathname === '/auth/login')) {
    const body = await readJson(req);
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    if (pathname === '/auth/signup') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return err(res, 400, 'validation_error', 'Enter a valid email address.');
      if (password.length < 10)
        return err(res, 400, 'validation_error', 'Password must be at least 10 characters.');
      if (users.has(email)) return err(res, 409, 'email_taken', 'An account with this email already exists.');
      const user = { id: randomUUID(), email, password };
      users.set(email, user);
      return startSession(res, 201, user);
    }
    const user = users.get(email);
    if (!user || user.password !== password)
      return err(res, 401, 'invalid_credentials', 'Invalid email or password.');
    return startSession(res, 200, user);
  }
  return err(res, 404, 'not_found', 'Not found.');
}).listen(port, () => console.warn(`mock api on :${port}`));
