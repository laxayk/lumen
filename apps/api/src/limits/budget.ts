import { HttpError } from '../http';

export interface BudgetLimits {
  /** LLM calls one user may make per UTC day. */
  perUserPerDay: number;
  /** LLM calls all users together may make per UTC day (protects the free Groq quota). */
  globalPerDay: number;
}

export const DEFAULT_BUDGET: BudgetLimits = { perUserPerDay: 100, globalPerDay: 1000 };

const MIN_RETRY = 5;

/**
 * Daily LLM call counters (per user and global) plus a circuit breaker. In memory: this is a
 * single-process app, and a restart only ever makes the guard more lenient for one day.
 * Call `consume(userId)` immediately BEFORE every LLM call; it throws a friendly 429/503
 * HttpError and the caller must then make no LLM call.
 */
export class LlmBudget {
  private day = '';
  private global = 0;
  private readonly perUser = new Map<string, number>();
  private breakerUntil = 0;

  constructor(
    private readonly limits: BudgetLimits = DEFAULT_BUDGET,
    private readonly now: () => number = Date.now
  ) {}

  private roll(): void {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.global = 0;
      this.perUser.clear();
    }
  }

  private secondsToMidnightUtc(): number {
    const t = new Date(this.now());
    const next = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1);
    return Math.max(MIN_RETRY, Math.ceil((next - t.getTime()) / 1000));
  }

  /** Reserve one LLM call or throw. */
  consume(userId: string): void {
    this.roll();
    const open = this.breakerUntil - this.now();
    if (open > 0) {
      const secs = Math.max(MIN_RETRY, Math.ceil(open / 1000));
      throw new HttpError(
        503,
        'service_busy',
        'The answer service is busy right now. Please try again in a little while. Uploading and browsing still work.',
        undefined,
        secs
      );
    }
    if (this.global >= this.limits.globalPerDay) {
      throw new HttpError(
        503,
        'daily_budget_exhausted',
        "Lumen's free daily question budget is used up. Please try again tomorrow. Uploading and browsing still work.",
        undefined,
        this.secondsToMidnightUtc()
      );
    }
    const used = this.perUser.get(userId) ?? 0;
    if (used >= this.limits.perUserPerDay) {
      throw new HttpError(
        429,
        'daily_limit_reached',
        `You have reached your daily limit of ${this.limits.perUserPerDay} questions. It resets at midnight UTC.`,
        undefined,
        this.secondsToMidnightUtc()
      );
    }
    this.perUser.set(userId, used + 1);
    this.global += 1;
  }

  /** Give a reserved call back (e.g. the request failed before reaching the LLM). */
  refund(userId: string): void {
    this.roll();
    const used = this.perUser.get(userId) ?? 0;
    if (used > 0) {
      this.perUser.set(userId, used - 1);
      this.global = Math.max(0, this.global - 1);
    }
  }

  /** Circuit breaker: call when the provider reports quota exhaustion (HTTP 429). */
  tripBreaker(seconds: number): void {
    this.breakerUntil = Math.max(this.breakerUntil, this.now() + Math.max(1, seconds) * 1000);
  }

  usage(userId: string): { user: number; global: number } {
    this.roll();
    return { user: this.perUser.get(userId) ?? 0, global: this.global };
  }
}
