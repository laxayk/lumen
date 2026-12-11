/**
 * Token counting for the chunker.
 *
 * Production should inject the embedder's own tokenizer (see embed/index.ts `loadTokenCounter`)
 * so counts match exactly. `estimateTokens` is the dependency-free default: a deliberately
 * slightly pessimistic approximation of the XLM-R sentencepiece tokenizer used by
 * multilingual-e5-small (letters ~4 chars/token, digits ~2/token, punctuation 1 each,
 * CJK 1 per character), so chunks built with it stay under the model limit.
 */
export type TokenCounter = (text: string) => number;

const PIECES =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|\p{L}{1,4}|\p{N}{1,2}|[^\s\p{L}\p{N}]/gu;

export const estimateTokens: TokenCounter = (text) => (text.match(PIECES) ?? []).length;

/** Embedding model input limit in tokens. */
export const EMBED_MODEL_LIMIT = 512;
/** Tokens the embedder adds around the content: "passage: " prefix (~4) + <s> and </s> (2). */
export const EMBED_OVERHEAD_TOKENS = 6;
/** Largest content size that still fits the model once the overhead is added. */
export const MAX_CONTENT_TOKENS = EMBED_MODEL_LIMIT - EMBED_OVERHEAD_TOKENS;
