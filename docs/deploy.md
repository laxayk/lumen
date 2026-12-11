# Deploying Lumen

Web on Vercel, API on Railway, database on Neon. Secrets live only in the host dashboards.

## API on Railway

1. New project from the GitHub repo. Root directory: the **repository root** (the API is an npm workspace and imports `packages/shared`). `railway.json` in the repo root sets the build (`npm ci`), the start command (`npm run start:api`), the health check (`/health`) and restart-on-failure. If you configure it by hand: start command `npm run start:api`, health check path `/health`.
2. Environment variables (Railway service settings):

| Variable                                                                                                | Value                                                                                          |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                              | `production` (Secure cookies, proxy trust). Required.                                          |
| `TRUST_PROXY`                                                                                           | `2` (Vercel rewrite + Railway proxy). Rate limits key on the client IP.                        |
| `DATABASE_URL`                                                                                          | Neon string, e.g. `postgres://user:pass@ep-xxx-pooler.region.aws.neon.tech/db?sslmode=require` |
| `WEB_ORIGIN`                                                                                            | The exact Vercel origin, e.g. `https://lumen.vercel.app` (CORS allows only this)               |
| `GROQ_API_KEY`                                                                                          | Your Groq key. Without it chat answers 503 `llm_not_configured`.                               |
| `GROQ_MODEL_MAIN`                                                                                       | `openai/gpt-oss-120b`                                                                          |
| `GROQ_MODEL_FAST`                                                                                       | `openai/gpt-oss-20b`                                                                           |
| `EMBED_BATCH`                                                                                           | `8` (default); use `2` on a small instance to lower peak memory                                |
| `INGEST_CONCURRENCY`                                                                                    | `1` (default)                                                                                  |
| `INGEST_TIMEOUT_MS`                                                                                     | `120000` (default)                                                                             |
| `GATE_MIN_COSINE`                                                                                       | optional, default `0.84`                                                                       |
| `RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL` | optional, defaults 20 / 10 / 300 / 100 / 1000                                                  |
| `LOG_LEVEL`                                                                                             | optional, default `info`                                                                       |

`PORT` is set by Railway. Do not set `SESSION_SECRET` (no longer used).

3. Neon: create the project, enable pgvector (the first migration runs `CREATE EXTENSION IF NOT EXISTS vector`). Use the **pooled** connection string for `DATABASE_URL` (prepared statements are turned off automatically for `-pooler` hosts) or the direct string. `sslmode=require` is mandatory. Migrations run on every start (`npm run db:migrate` before listening) and are idempotent.
4. Redeploy: push to the connected branch, or "Redeploy" in Railway. Restarting re-queues documents stuck in `processing` (at most 2 starts per document, then they are failed with a reason).

### Memory

The embedder needs about **1.3 GB peak RSS** while ingesting. Railway's free/trial limits may be too small. Check the service's memory graph after the first upload.

- First choice: a Railway plan with at least 2 GB.
- If memory is tight: `EMBED_BATCH=2` lowers the peak (slower ingestion).
- Fallback hosts: Render (a 2 GB instance) or Fly.io (`shared-cpu-2x` with 2 GB). The start command is the same (`npm run start:api`), health check `/health`; free Render sleeps after about 15 minutes idle (30-60 s wake-up, and the embedding model reloads on the first upload).
- A smaller embedding model is not configurable yet: the model and its 384 dimensions are fixed in `apps/api/src/embed/` and the schema.

### Cold start

The API keeps the embedding model in memory, so it should not sleep. After a restart the first ingestion loads the model (a few seconds, more if the model must be downloaded: bake it into the image or set `EMBED_CACHE_DIR` to a persistent volume). Neon may take a few seconds to wake after idling; the API waits up to 15 s to connect.

## Web on Vercel

Set `API_URL` to the Railway public URL; the `/api/*` rewrite strips the prefix, so cookies stay first-party.

## Smoke checklist (record results here after deploying)

- [ ] `GET <api>/health` returns `{"status":"ok","db":"up"}`
- [ ] Sign up in an incognito window, reload: still signed in (cookie is first-party and Secure)
- [ ] Upload an unseen PDF: status goes processing to ready; the document shows page progress
- [ ] Ask a question: cited answer; click a citation: passage and context open
- [ ] Ask something not in the document: refusal with closest passages
- [ ] Second account: cannot see or open the first account's documents or conversations (404)
- [ ] Delete a document: its chats show "removed" and search no longer finds it
- [ ] Memory of the API service stays below the plan limit during a 50-page upload
