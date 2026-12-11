/**
 * Thin typed Groq chat-completions client (LUM-016).
 *
 * - Plain fetch, no SDK. JSON mode via `json: true`.
 * - Per-request timeout. Retries 429/5xx/timeouts/network errors with exponential backoff
 *   (honouring Retry-After), then falls back from the main model to the fast model and sets
 *   `degraded: true`. A Retry-After longer than `maxWaitMs` is not waited out: we fall back
 *   straight away so the user is not left hanging.
 * - Typed errors the API can turn into friendly messages (GroqRateLimitedError carries
 *   `retryAfterSeconds`).
 * - NEVER logs or embeds prompts, completions or the API key in errors or messages.
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  messages: ChatMessage[];
  /** Ask for a JSON object response (response_format json_object). */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  /** 'main' (default) tries main then fast; 'fast' uses only the fast model (no degraded flag). */
  model?: 'main' | 'fast';
}

export interface ChatResult {
  content: string;
  /** Model that actually produced the answer. */
  model: string;
  /** True when the answer came from the fallback model although the main one was requested. */
  degraded: boolean;
  usage?: { promptTokens: number; completionTokens: number };
}

export type GroqErrorCode =
  'not_configured' | 'rate_limited' | 'unavailable' | 'timeout' | 'auth' | 'bad_request' | 'bad_response';

export class GroqError extends Error {
  constructor(
    public readonly code: GroqErrorCode,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = 'GroqError';
  }
}

export class GroqRateLimitedError extends GroqError {
  constructor(public readonly retryAfterSeconds: number | undefined) {
    super(
      'rate_limited',
      retryAfterSeconds
        ? `The AI service is rate limited. Try again in ${retryAfterSeconds}s.`
        : 'The AI service is rate limited. Try again shortly.',
      429
    );
    this.name = 'GroqRateLimitedError';
  }
}

export interface GroqClientOptions {
  apiKey: string | undefined;
  mainModel?: string;
  fastModel?: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Retries per model after the first attempt. Default 1 ("retry once, then fall back"). */
  retriesPerModel?: number;
  baseDelayMs?: number;
  /** Longest Retry-After we are willing to sleep through. Default 8s. */
  maxWaitMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface GroqClient {
  chat(req: ChatRequest): Promise<ChatResult>;
}

type Failure = { error: GroqError; retryable: boolean; retryAfterMs?: number };

function parseRetryAfter(h: string | null): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs) && secs >= 0) return Math.ceil(secs * 1000);
  const date = Date.parse(h);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

export function createGroqClient(opts: GroqClientOptions): GroqClient {
  const mainModel = opts.mainModel ?? 'openai/gpt-oss-120b';
  const fastModel = opts.fastModel ?? 'openai/gpt-oss-20b';
  const baseUrl = opts.baseUrl ?? 'https://api.groq.com/openai/v1';
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const retries = opts.retriesPerModel ?? 1;
  const baseDelay = opts.baseDelayMs ?? 500;
  const maxWait = opts.maxWaitMs ?? 8_000;
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function attempt(model: string, req: ChatRequest): Promise<ChatResult | Failure> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model,
          messages: req.messages,
          temperature: req.temperature ?? 0,
          // OpenAI's own newer models reject `max_tokens` and want `max_completion_tokens`.
          ...(req.maxTokens
            ? baseUrl.includes('api.openai.com')
              ? { max_completion_tokens: req.maxTokens }
              : { max_tokens: req.maxTokens }
            : {}),
          ...(req.json ? { response_format: { type: 'json_object' } } : {}),
          // gpt-oss models reason before answering; reasoning tokens count against max_tokens, so keep it short.
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {})
        }),
        signal: controller.signal
      });
      if (res.status === 429) {
        const ra = parseRetryAfter(res.headers.get('retry-after'));
        return {
          error: new GroqRateLimitedError(ra === undefined ? undefined : Math.ceil(ra / 1000)),
          retryable: true,
          retryAfterMs: ra
        };
      }
      if (res.status >= 500) {
        return {
          error: new GroqError('unavailable', 'The AI service is temporarily unavailable.', res.status),
          retryable: true,
          retryAfterMs: parseRetryAfter(res.headers.get('retry-after'))
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          error: new GroqError('auth', 'The AI service rejected our credentials.', res.status),
          retryable: false
        };
      }
      if (!res.ok) {
        return {
          error: new GroqError('bad_request', 'The AI service rejected the request.', res.status),
          retryable: false
        };
      }
      const body = (await res.json()) as {
        choices?: { message?: { content?: unknown } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        return {
          error: new GroqError('bad_response', 'The AI service returned an unexpected response.'),
          retryable: true
        };
      }
      return {
        content,
        model,
        degraded: false,
        ...(body.usage
          ? {
              usage: {
                promptTokens: body.usage.prompt_tokens ?? 0,
                completionTokens: body.usage.completion_tokens ?? 0
              }
            }
          : {})
      };
    } catch (err) {
      const aborted = controller.signal.aborted || (err as { name?: string })?.name === 'AbortError';
      return {
        error: aborted
          ? new GroqError('timeout', 'The AI service took too long to respond.')
          : new GroqError('unavailable', 'Could not reach the AI service.'),
        retryable: true
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function tryModel(model: string, req: ChatRequest): Promise<ChatResult | Failure> {
    let last: Failure | undefined;
    for (let i = 0; i <= retries; i++) {
      const r = await attempt(model, req);
      if ('content' in r) return r;
      if (!r.retryable) return r;
      last = r;
      if (i < retries) {
        const wait = r.retryAfterMs ?? baseDelay * 2 ** i;
        if (wait > maxWait) break; // not worth waiting: go to the fallback now
        await sleep(wait);
      }
    }
    return last as Failure;
  }

  return {
    async chat(req) {
      if (!opts.apiKey)
        throw new GroqError('not_configured', 'The AI service is not configured (missing API key).');
      const models = req.model === 'fast' ? [fastModel] : [mainModel, fastModel];
      let failure: Failure | undefined;
      for (const [i, model] of models.entries()) {
        const r = await tryModel(model, req);
        if ('content' in r) return { ...r, degraded: i > 0 && mainModel !== fastModel };
        if (!r.retryable) throw r.error;
        failure = r;
      }
      throw (failure as Failure).error;
    }
  };
}
