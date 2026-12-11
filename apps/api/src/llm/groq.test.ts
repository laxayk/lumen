import { describe, expect, it, vi } from 'vitest';
import { createGroqClient, GroqError, GroqRateLimitedError } from './groq.js';

const ok = (content: string, model = 'm') =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
      model
    }),
    {
      status: 200
    }
  );
const status = (s: number, headers: Record<string, string> = {}) =>
  new Response('{}', { status: s, headers });

function client(responses: (Response | Error | 'hang')[], extra = {}) {
  const calls: { model: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const queue = [...responses];
  const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ model: String(body.model), body, headers: new Headers(init?.headers) });
    const next = queue.shift();
    if (next === 'hang')
      return new Promise<Response>((_res, rej) =>
        init?.signal?.addEventListener('abort', () =>
          rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        )
      );
    if (next instanceof Error) throw next;
    return next ?? status(500);
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  const c = createGroqClient({
    apiKey: 'test-key-123',
    fetchImpl,
    sleep: async (ms) => void sleeps.push(ms),
    timeoutMs: 50,
    ...extra
  });
  return { c, calls, sleeps };
}
const req = { messages: [{ role: 'user' as const, content: 'secret document text' }] };

describe('groq client', () => {
  it('returns content from the main model, not degraded; sends JSON mode and auth', async () => {
    const { c, calls } = client([ok('{"a":1}')]);
    const r = await c.chat({ ...req, json: true });
    expect(r).toMatchObject({ content: '{"a":1}', model: 'openai/gpt-oss-120b', degraded: false });
    expect(r.usage).toEqual({ promptTokens: 3, completionTokens: 2 });
    expect(calls[0]?.body.response_format).toEqual({ type: 'json_object' });
    expect(calls[0]?.headers.get('authorization')).toBe('Bearer test-key-123');
  });

  it('429 with retry-after: retries once, then falls back to the fast model with degraded=true', async () => {
    const { c, calls, sleeps } = client([
      status(429, { 'retry-after': '2' }),
      status(429, { 'retry-after': '2' }),
      ok('hi')
    ]);
    const r = await c.chat(req);
    expect(calls.map((x) => x.model)).toEqual([
      'openai/gpt-oss-120b',
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b'
    ]);
    expect(r).toMatchObject({ content: 'hi', model: 'openai/gpt-oss-20b', degraded: true });
    expect(sleeps).toEqual([2000]); // honoured retry-after
  });

  it('long retry-after is not waited out: falls back immediately', async () => {
    const { c, calls, sleeps } = client([status(429, { 'retry-after': '60' }), ok('x')]);
    const r = await c.chat(req);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([]);
    expect(r.degraded).toBe(true);
  });

  it('500 retries with exponential backoff then succeeds on the same model', async () => {
    const { c, calls, sleeps } = client([status(500), ok('fine')], { retriesPerModel: 2, baseDelayMs: 100 });
    const r = await c.chat(req);
    expect(r.degraded).toBe(false);
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([100]);
  });

  it('backoff doubles across retries', async () => {
    const { c, sleeps } = client([status(503), status(503), status(503), ok('z')], {
      retriesPerModel: 3,
      baseDelayMs: 100
    });
    await c.chat(req);
    expect(sleeps).toEqual([100, 200, 400]);
  });

  it('hard failure: everything 500 -> typed unavailable error, nothing returned', async () => {
    const { c, calls } = client([status(500), status(500), status(500), status(500)]);
    const err = await c.chat(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GroqError);
    expect((err as GroqError).code).toBe('unavailable');
    expect(calls).toHaveLength(4);
  });

  it('rate limited everywhere -> GroqRateLimitedError with retryAfterSeconds', async () => {
    const h = { 'retry-after': '3' };
    const { c } = client([status(429, h), status(429, h), status(429, h), status(429, h)]);
    const err = await c.chat(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GroqRateLimitedError);
    expect((err as GroqRateLimitedError).retryAfterSeconds).toBe(3);
    expect((err as Error).message).toContain('3s');
  });

  it('timeout is retried, then falls back; final timeout is typed', async () => {
    const { c } = client(['hang', 'hang', 'hang', 'hang']);
    const err = await c.chat(req).catch((e: unknown) => e);
    expect((err as GroqError).code).toBe('timeout');
    const { c: c2, calls } = client(['hang', 'hang', ok('late')]);
    const r = await c2.chat(req);
    expect(r.degraded).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('network error is retryable', async () => {
    const { c } = client([new TypeError('fetch failed'), ok('ok')]);
    expect((await c.chat(req)).content).toBe('ok');
  });

  it('401 and 400 fail fast without retry', async () => {
    const a = client([status(401)]);
    expect(((await a.c.chat(req).catch((e: unknown) => e)) as GroqError).code).toBe('auth');
    expect(a.calls).toHaveLength(1);
    const b = client([status(400)]);
    expect(((await b.c.chat(req).catch((e: unknown) => e)) as GroqError).code).toBe('bad_request');
  });

  it('model "fast" uses only the fast model and is not degraded', async () => {
    const { c, calls } = client([ok('q')]);
    const r = await c.chat({ ...req, model: 'fast' });
    expect(calls.map((x) => x.model)).toEqual(['openai/gpt-oss-20b']);
    expect(r.degraded).toBe(false);
  });

  it('missing key -> not_configured, no request made', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const c = createGroqClient({ apiKey: undefined, fetchImpl });
    expect(((await c.chat(req).catch((e: unknown) => e)) as GroqError).code).toBe('not_configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('errors and console never contain prompts or the key', async () => {
    const spy = vi.spyOn(console, 'log');
    const { c } = client([status(500), status(500), status(500), status(500)]);
    const err = (await c.chat(req).catch((e: unknown) => e)) as Error;
    const text = `${err.message} ${err.stack ?? ''} ${JSON.stringify(err)}`;
    expect(text).not.toContain('secret document text');
    expect(text).not.toContain('test-key-123');
    expect(spy).not.toHaveBeenCalled();
  });

  it('works with any OpenAI-compatible endpoint: reasoning_effort only for gpt-oss, max_completion_tokens for api.openai.com', async () => {
    const gptOss = client([ok('{"a":1}')]);
    await gptOss.c.chat({ ...req, maxTokens: 50 });
    expect(gptOss.calls[0]!.body).toMatchObject({ reasoning_effort: 'low', max_tokens: 50 });

    const other = client([ok('hi')], { mainModel: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' });
    await other.c.chat({ ...req, maxTokens: 50 });
    const body = other.calls[0]!.body;
    expect(body).not.toHaveProperty('reasoning_effort');
    expect(body).not.toHaveProperty('max_tokens');
    expect(body).toMatchObject({ model: 'gpt-4o-mini', max_completion_tokens: 50 });
  });
});
