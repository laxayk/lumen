# Deploying Lumen

Web on Vercel, API on Railway, database on Neon. Secrets live only in the host dashboards.

## API on Railway

1. New project from the GitHub repo. Root directory: the **repository root** (the API is an npm workspace and imports `packages/shared`). There is deliberately **no `railway.json`** (a root one applied to every service and made the web service run the API's migrations). Set the builder per service in Railway: api uses the Dockerfile `apps/api/Dockerfile`, web uses `apps/web/Dockerfile`. If you configure it by hand: start command `npm run start:api`, health check path `/health`.
2. Environment variables (Railway service settings):

| Variable                                                                                                | Value                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`                                                                                              | `production` (Secure cookies, proxy trust). Required.                                                                                                        |
| `TRUST_PROXY`                                                                                           | `2` (Vercel rewrite + Railway proxy). Rate limits key on the client IP.                                                                                      |
| `DATABASE_URL`                                                                                          | Neon string, e.g. `postgres://user:pass@ep-xxx-pooler.region.aws.neon.tech/db?sslmode=require`                                                               |
| `WEB_ORIGIN`                                                                                            | The exact Vercel origin, e.g. `https://lumen.vercel.app` (CORS allows only this)                                                                             |
| `GROQ_API_KEY`                                                                                          | Your Groq key. Without it chat answers 503 `llm_not_configured`.                                                                                             |
| `GROQ_MODEL_MAIN`                                                                                       | `openai/gpt-oss-120b`                                                                                                                                        |
| `GROQ_MODEL_FAST`                                                                                       | `openai/gpt-oss-20b`                                                                                                                                         |
| `EMBED_BATCH`                                                                                           | `8` (default); use `2` on a small instance to lower peak memory                                                                                              |
| `INGEST_CONCURRENCY`                                                                                    | `1` (default)                                                                                                                                                |
| `INGEST_TIMEOUT_MS`                                                                                     | `120000` (default)                                                                                                                                           |
| `GATE_MIN_COSINE`                                                                                       | optional, default `0.84`                                                                                                                                     |
| `RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL` | optional, defaults 20 / 10 / 300 / 100 / 1000                                                                                                                |
| `MAX_TOTAL_BYTES`, `MAX_BYTES_PER_USER`, `MAX_DOCS_PER_USER`, `MAX_TOTAL_DOCS`                          | optional storage caps, defaults 300 MB / 100 MB / 30 / 2000 (uploaded files live in Postgres; keep `MAX_TOTAL_BYTES` well below the Neon free plan's 0.5 GB) |
| `LOG_LEVEL`                                                                                             | optional, default `info`                                                                                                                                     |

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

The browser only talks to same-origin `/api/*`; `apps/web/next.config.ts` rewrites it to the Railway API (`/api/x` becomes `<API_URL>/x`), so the session cookie stays first-party. No `vercel.json` is needed (Vercel detects Next.js and the npm workspace).

Project settings:

| Setting                        | Value                                                                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework preset               | Next.js (auto-detected)                                                                                                                       |
| Root Directory                 | `apps/web` (leave "Include source files outside of the Root Directory" **enabled**: the web app imports `packages/shared` from the workspace) |
| Install command                | default (Vercel runs `npm install` at the repository root because of the workspaces)                                                          |
| Build command                  | default (`next build`, from `apps/web/package.json`)                                                                                          |
| Output directory               | default                                                                                                                                       |
| Node.js version                | 22.x (the repo requires `>=20`; verified locally with Node 22)                                                                                |
| Environment variable `API_URL` | the Railway public URL, e.g. `https://lumen-api.up.railway.app` (no trailing path), enabled for **Production and Preview, and for Build**     |

Things to know:

- **`API_URL` is baked at build time.** Next computes `rewrites()` during `next build` and stores the destination in `.next/routes-manifest.json` (checked: building with `API_URL=https://example-api.up.railway.app` produced `"destination": "https://example-api.up.railway.app/:path*"`). Changing `API_URL` in Vercel therefore needs a **redeploy** (a rebuild; "Redeploy" without cache is safest). `src/lib/server-auth.ts` also reads `API_URL` at runtime on the server, so keep one value for both.
- **No secrets or `NEXT_PUBLIC_*` variables** exist in the web app. Only `API_URL` is read, and only on the server and in `next.config.ts`; the production build output under `.next/static` contains neither the API URL nor any key (checked by grep). Do not add the Groq key, the database URL or anything else to the Vercel project.
- **Upload size through the proxy.** Next buffers proxied request bodies and truncates past `experimental.proxyClientMaxBodySize` (installed Next 16.5.1 still supports it; default 10 MiB, set to `16mb` in `next.config.ts` because a 10 MB file plus multipart overhead can exceed the default). Verified locally with `next build && next start` and a stub backend: 1, 10 and 14 MiB bodies arrived complete at the backend through `/api/documents`; a 17 MiB body logged `Request body exceeded 16MB` and was cut off. The API itself rejects files over 10 MB, so 16 MiB is only headroom.
- **Not verified: Vercel's own limits.** On Vercel an external rewrite is served by Vercel's routing layer, not by the Next server, so `proxyClientMaxBodySize` may not even apply, and Vercel may impose its own request-body or timeout limits on proxied requests (the documented 4.5 MB limit is for Vercel Functions; whether it also covers external rewrites could not be checked without deploying). **After the first deploy, upload a ~9 MB PDF through the Vercel URL** (smoke checklist). If it fails with 413 or a cut-off body, the fallback is to send uploads straight to the Railway origin (needs `WEB_ORIGIN` CORS with credentials and a cookie that works cross-site, which is a code change), or to move the web app to a host that runs `next start`.
- `TRUST_PROXY=2` on the API assumes exactly two hops (Vercel, then Railway). If the first request after deploy shows every user sharing one rate-limit bucket, adjust it.

## Smoke checklist (record results here after deploying)

- [ ] `GET <api>/health` returns `{"status":"ok","db":"up","llm":"groq"}` (never `"fake"` in production: the API refuses to start with `LLM_MODE=fake`)
- [ ] Sign up in an incognito window, reload: still signed in (cookie is first-party and Secure)
- [ ] Upload an unseen PDF: status goes processing to ready; the document shows page progress
- [ ] Upload a ~9 MB PDF through the Vercel URL (checks the rewrite body-size limit)
- [ ] Ask a question: cited answer; click a citation: passage and context open
- [ ] Ask something not in the document: refusal with closest passages
- [ ] Second account: cannot see or open the first account's documents or conversations (404)
- [ ] Delete a document: its chats show "removed" and search no longer finds it
- [ ] Memory of the API service stays below the plan limit during a 50-page upload

> Update (2026-12-12): `railway.json` now builds the API from `apps/api/Dockerfile` (the image we verified with docker compose; the model is baked in, migrations run on start) instead of Nixpacks. Railway injects `PORT`; the app reads it. Pick the Hobby plan (the trial's 1 GB limit is below the embedder's peak) and set a monthly usage limit.

> Correction (2026-12-12): there is deliberately NO `railway.json` in the repo. Railway applies a root-level config file to every service built from the repo, so a root `railway.json` pointing at the API's Dockerfile made the web service run the API's start command and crash (`DATABASE_URL is required to run migrations`). Each Railway service sets its own builder in its Settings instead: `api` uses the Dockerfile builder with path `apps/api/Dockerfile`, `web` uses `apps/web/Dockerfile`, and `postgres` is the `pgvector/pgvector:pg18` image with a volume at `/var/lib/postgresql`. Variables: see the table above (`web` needs only `PORT=3000` and `API_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000`; `api` needs `DATABASE_URL` built from the postgres variables, `WEB_ORIGIN` = the public web URL, `GROQ_API_KEY`, `NODE_ENV=production`, `TRUST_PROXY=2`, `PORT=4000`).

## Deployment log (2026-12-12): Railway, three services, smoke-tested

- URL: https://lumen-web.up.railway.app (generated by Railway from the service name `web`; no custom domain).
- Services: `postgres` (`pgvector/pgvector:pg18`, volume at `/var/lib/postgresql`), `api` (Dockerfile builder, `apps/api/Dockerfile`), `web` (Dockerfile builder, `apps/web/Dockerfile`), all in Singapore; branch `main`, auto-deploy on push.
- Found while deploying: a root `railway.json` was applied to every service and made `web` run the API (removed); Railway's config-as-code is deprecated for new services anyway.
- Smoke test on the public URL (real Groq, real embedder): `/api/health` -> `{status: ok, db: up, llm: groq}`; browser signup lands in `/app` (Secure cookie over https works through the Next proxy); API-level run: signup, upload (markdown, text with an injection sentence, 59-page PDF with 33 tables), real summaries, injection flagged (2 findings) and not obeyed, grounded answers with verbatim citations, follow-up rewrite, refusal of an unrelated question, in the UI: grounded answer "$184,500" with 2 verified citations and the source panel, delete of the cited document flips the answer to "Source removed" immediately and the toast confirms.
- Not tested on production: upload through the browser file picker (the API path was tested), mobile devices, a cold start after the services are paused and resumed, concurrent users.

## Production verification (2026-12-12, after the deployment log above)

- **Resource limits (Railway service settings):** api 2 vCPU / 2 GB, web 1 vCPU / 1 GB, postgres 1 vCPU / 1 GB. Changing them redeploys the service.
- **Embedder memory on the host:** the api's memory graph (Railway Metrics, last 15 minutes after a redeploy and two small ingestions) peaked near 1.1 GiB while the model loaded and settled around 0.85 GiB; CPU peaked near 0.5 of 2 vCPU. The 2 GB limit has headroom; a 1 GB limit would not (the README quotes about 1.3 GB peak while ingesting).
- **Two-account isolation on production** (API level, two throwaway accounts; credentials generated per run and never recorded): account A uploaded a small text file and got a cited answer containing its codename. Account B then got **404** for A's document, summary, conversation messages, delete, replace and conversation delete; creating a chat scoped to A's document id returned 404 ("Document not found"); asking the same question as B returned a refusal with no citations; a request with no cookie returned 401; A still had the document afterwards.
- **Continuous integration:** GitHub Actions is green on `main` and `develop` (typecheck, lint, tests, Playwright against the mock API) on a clean checkout.
- **Static design pages** are served at `/design` and `/design/system/architecture.html` (not linked from the app; see the README).
- **Still not tested on production:** a cold start after the services are paused and resumed, mobile devices, concurrent users. A browser file-picker upload was done by the owner during manual testing; there is no recorded log of it.
- **Fresh clone, `docker compose up` (2026-12-12):** cloned `origin/main` (3a33ab6) into a temp directory, copied `.env.example` to `.env` without a key, ran `docker compose up --build -d`: the API reported `{"status":"ok","db":"up","llm":"none"}` after 56 s. Signup, upload and indexing worked through the web proxy on `localhost:3000`, and `/design` was served. Idle memory: api about 850 MiB, web about 98 MiB, db about 79 MiB. Image sizes: api 3.12 GB, web 1.26 GB. The 56 s is not a cold-build time (Docker layers were cached from earlier builds on this machine). Still unverified: `linux/amd64`, Docker Desktop, a cold build on a slow network.
