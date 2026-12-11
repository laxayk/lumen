/**
 * Local embedding service (LUM-013, decision D3).
 *
 * multilingual-e5-small runs in-process via @huggingface/transformers (quantised ONNX).
 * Vectors are 384-dim and L2-normalised, so cosine similarity == dot product.
 * E5 needs "passage: " / "query: " prefixes; they are added here so callers never forget.
 * The model is lazy-loaded once. Document text is never logged.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, pipeline, AutoTokenizer } from '@huggingface/transformers';

export const EMBED_MODEL = 'Xenova/multilingual-e5-small';
export const EMBED_DIMS = 384;
/** Hard model limit (tokens, incl. special tokens, and the prefix). */
export const EMBED_MAX_TOKENS = 512;
// Batch 8 keeps peak RSS lowest (padding to the longest text in a batch grows memory fast).
const DEFAULT_BATCH = 8;

const here = path.dirname(fileURLToPath(import.meta.url));
// apps/api/.cache is gitignored. Override with EMBED_CACHE_DIR (e.g. a baked path in Docker).
env.cacheDir = process.env.EMBED_CACHE_DIR ?? path.resolve(here, '../../.cache/models');

type Extractor = (
  texts: string[],
  opts: { pooling: 'mean'; normalize: boolean }
) => Promise<{ tolist(): number[][] }>;

let extractorPromise: Promise<Extractor> | undefined;
let tokenizerPromise: Promise<Tokenizer> | undefined;
type Tokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;

let extractorReady = false;
/** True once the embedding model is loaded (false while it is still downloading on a first run). */
export const embedderLoaded = (): boolean => extractorReady;

function getExtractor(): Promise<Extractor> {
  extractorPromise ??= pipeline('feature-extraction', EMBED_MODEL, { dtype: 'q8' }).then((p) => {
    extractorReady = true;
    return p as unknown as Extractor;
  });
  // allow retry if loading failed (e.g. offline)
  extractorPromise.catch(() => {
    extractorPromise = undefined;
  });
  return extractorPromise;
}

/** The embedder's own tokenizer, shared with the chunker so token counts agree. */
export function getTokenizer(): Promise<Tokenizer> {
  tokenizerPromise ??= AutoTokenizer.from_pretrained(EMBED_MODEL);
  tokenizerPromise.catch(() => {
    tokenizerPromise = undefined;
  });
  return tokenizerPromise;
}

/** Count tokens the way the embedder will (content only, no special tokens). */
export async function countTokens(text: string): Promise<number> {
  const tok = await getTokenizer();
  return (tok.encode(text, { add_special_tokens: false }) as number[]).length;
}

/** Tokens added around the content by the prefix and special tokens. */
export const EMBED_OVERHEAD_TOKENS = 6;

/** True if the model would NOT truncate a passage with this many content tokens. */
export const fitsEmbedder = (contentTokens: number) =>
  contentTokens + EMBED_OVERHEAD_TOKENS <= EMBED_MAX_TOKENS;

/**
 * Worker helper: drops empty/whitespace-only texts (the model returns meaningless vectors for
 * them). `indices` maps each kept text back to its position in the input.
 */
export function filterEmbeddable(texts: string[]): { texts: string[]; indices: number[] } {
  const out: string[] = [];
  const indices: number[] = [];
  texts.forEach((t, i) => {
    if (t.trim() !== '') {
      out.push(t);
      indices.push(i);
    }
  });
  return { texts: out, indices };
}

async function embedWithPrefix(
  prefix: string,
  texts: string[],
  batchSize = DEFAULT_BATCH
): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (texts.some((t) => t.trim() === '')) throw new Error('embed: empty text; use filterEmbeddable() first');
  const extract = await getExtractor();
  // Guard: the model silently truncates at 512 tokens, which would index only part of a chunk.
  const counter = await loadTokenCounter();
  const tooLong = texts.filter((t) => !fitsEmbedder(counter(t))).length;
  if (tooLong > 0) {
    // counts only, never the text
    console.warn(
      `[embed] ${tooLong} text(s) exceed ${EMBED_MAX_TOKENS} tokens with overhead and will be truncated`
    );
  }
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize).map((t) => prefix + t);
    const tensor = await extract(batch, { pooling: 'mean', normalize: true });
    out.push(...tensor.tolist());
  }
  return out;
}

/** Embed document chunks. Order of results matches order of inputs. */
export function embedPassages(texts: string[], batchSize?: number): Promise<number[][]> {
  return embedWithPrefix('passage: ', texts, batchSize);
}

/** Embed one user question. */
export async function embedQuery(text: string): Promise<number[]> {
  const [v] = await embedWithPrefix('query: ', [text]);
  if (!v) throw new Error('Embedding returned no vector');
  return v;
}

/** Cosine similarity for already-normalised vectors. */
export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] ?? 0) * (b[i] ?? 0);
  return s;
}

/**
 * Loads the tokenizer once and returns a synchronous counter (content tokens only) for the
 * chunker, so chunk sizes are measured exactly as the embedder will see them.
 */
export async function loadTokenCounter(): Promise<(text: string) => number> {
  const tok = await getTokenizer();
  return (text) => (tok.encode(text, { add_special_tokens: false }) as number[]).length;
}

/** Load the model and tokenizer now (downloads on a first run) so the first upload does not wait for it. */
export async function warmEmbedder(): Promise<void> {
  await loadTokenCounter();
  await embedQuery('warm up');
}
