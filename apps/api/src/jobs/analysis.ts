import { HttpError } from '../http';
import type { LlmBudget } from '../limits';
import { analyseDocument, type AnalysisChunk, type AnalysisResult, type ChatLlm } from '../ingest/analyse';

/** Runs the injection scan and AI summary for one document. Never throws. */
export type Analyser = (input: { userId: string; chunks: AnalysisChunk[] }) => Promise<AnalysisResult>;

/**
 * The scan always runs; the summary needs the LLM and is charged against the same daily budget as
 * chat (one call). Without an LLM or budget the result has `summary: null` and the UI offers retry.
 */
export function createAnalyser(llm: ChatLlm | undefined, budget: LlmBudget): Analyser {
  return async ({ userId, chunks }) => {
    if (!llm) {
      const scanned = await analyseDocument({
        chunks,
        llm: {
          chat: () => Promise.reject(Object.assign(new Error('not configured'), { code: 'not_configured' }))
        }
      });
      return scanned;
    }
    try {
      budget.consume(userId);
    } catch (err) {
      const scan = await analyseDocument({
        chunks,
        llm: { chat: () => Promise.reject(new Error('budget')) }
      });
      return {
        ...scan,
        summary: null,
        summaryFailure: 'rate_limited',
        ...(err instanceof HttpError && err.retryAfterSeconds
          ? { retryAfterSeconds: err.retryAfterSeconds }
          : {})
      };
    }
    const result = await analyseDocument({ chunks, llm });
    if (result.summary === null) budget.refund(userId);
    return result;
  };
}
