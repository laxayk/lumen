/* eslint-disable no-console */
/**
 * Docker build step: downloads and loads the embedding model once so the image contains it
 * (nothing is fetched at runtime). Fails the build if the model cannot be loaded.
 *   EMBED_CACHE_DIR=/app/models npx tsx apps/api/scripts/warm-model.ts
 */
import { embedQuery, loadTokenCounter } from '../src/embed/index.js';

const v = await embedQuery('warm-up');
const count = await loadTokenCounter();
if (v.length !== 384 || count('hello world') < 1) throw new Error('embedding model did not load correctly');
console.log('embedding model cached');
