import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { parseEnv, type Env } from './env';

export { parseEnv, EnvError, type Env } from './env';

// The single .env lives at the repo root, whatever directory the API is started from.
loadDotenv({ path: fileURLToPath(new URL('../../../../.env', import.meta.url)), quiet: true });

let cached: Env | undefined;

/** Load and validate process.env once. Throws EnvError when invalid. */
export function loadEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
