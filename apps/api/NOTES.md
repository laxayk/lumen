# API deployment notes

- **Set `NODE_ENV=production` on the host.** It turns on the `Secure` flag of the `lumen_session` cookie, `trust proxy` (so per-IP rate limits see the real client address behind Railway/Render) and the check that rejects the `.env.example` placeholder `SESSION_SECRET`. The API does not warn when it is unset, so a forgotten variable silently means non-Secure cookies.
- `SESSION_SECRET` was removed: sessions are 256-bit random tokens stored as SHA-256 hashes, so a pepper adds nothing, and nothing in the code read it. Old `.env` files that still contain it are ignored.
- `TRUST_PROXY` = number of proxy hops that set `X-Forwarded-For` (Vercel rewrite + Railway = 2). Rate limits key on the client IP, so a wrong value makes everyone share one bucket (too low) or lets clients spoof IPs (too high). Default: 1 in production, 0 otherwise.
- All API responses carry `Cache-Control: no-store`. Expired sessions are purged on boot and hourly.
- Migrations (0003 adds a unique live-sha256 index that closes the concurrent-upload race) are applied with `npm run db:migrate` (idempotent; `drizzle/` holds the SQL). `0001_owner_integrity.sql` was reordered by hand so the unique constraints exist before the composite foreign keys that reference them.
- Guard and limit settings: `RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL`, `INGEST_CONCURRENCY`.

## Demo model (LUM-041)

- `LLM_MODE=fake` replaces Groq with `src/llm/fake.ts`, a deterministic extractive model (same `chat` interface: follow-up rewrite, answer JSON with verbatim quotes, summary/topics/questions JSON). For development, QA and demos without a key only.
- Safety: the env schema rejects `LLM_MODE=fake` when `NODE_ENV=production` (the API exits with an error naming `LLM_MODE`). `GET /health` returns `llm: "groq" | "fake" | "none"`; the web app shows a "Demo mode: extractive answers, no real language model" badge when it is `fake`. A warning is logged at start.
- Limits: it cannot paraphrase, combine facts or calculate; question quality is not representative of the real model. Retrieval, gate and verification are the real code paths.

## Isolation suite and mutation check (LUM-031)

- `src/__tests__/security-isolation.test.ts` enumerates every route registered in the Express app (`helpers/routes.ts` walks `app.router.stack`). A route with a path parameter must have a case in `ISOLATION_CASES`; any other route must be in `NO_ID_ROUTES` with a reason, otherwise the suite fails. User B then calls every id route with user A's ids: each must return the same 404 body as an unknown id, make no LLM call, and leave a full snapshot of A's rows unchanged.
- `npm run test:mutation -w @lumen/api` (script `apps/api/scripts/mutation-check.ts`) removes one `user_id` filter at a time, runs the isolation suites, requires them to fail, and restores the file (also on Ctrl-C). Last run, all detected:
  - documents.get, documents.delete (target select), chunks.searchVector, chunks.getWithNeighbours, conversations.get, conversations.delete, messages.listByConversation, citations.listByMessage: each KILLED by 1 to 8 failing tests.
  - chunks.searchText and a second searchVector variant: these have two independent guards (the `chunks.user_id` filter and the owner condition of the join to `documents`), so removing only one is an equivalent mutant by design. The script removes both and both are KILLED.
- When a summary route exists, add it to `ISOLATION_CASES`; the inventory test will fail until you do.

## Host sizing and memory

- The local embedder (multilingual-e5-small, ONNX in-process) peaks at about **1.3 GB RSS** in a fresh process while ingesting; steady state after a job is lower but the runtime does not return all memory. Plan for **at least 2 GB RAM**.
- `EMBED_BATCH` (default 8, range 1-32) is the number of passages per embedder call. `EMBED_BATCH=2` lowers the peak noticeably at the cost of slower ingestion. `INGEST_CONCURRENCY` stays at 1.
- Hosts with less than 1 GB cannot run the embedder at all. A smaller or different embedding model would need a change in `src/embed/` (the dimension is fixed at 384 in the schema); that module is owned by the ingestion developer.
- Ingestion is protected by a crash-loop guard (a document whose ingestion started more than 2 times is failed with a readable reason) and a wall-clock limit per job (`INGEST_TIMEOUT_MS`, default 120000). The limit cannot interrupt a synchronous CPU loop inside a library call; it only stops waiting for a job that hangs or runs slowly asynchronously.

## Production start

- `npm run start:api` (root) = `npm run db:migrate && tsx src/server.ts` in `apps/api`: migrations run before the server listens, then the API starts. `tsx` is a runtime dependency because the API runs its TypeScript directly (there is no build step).
- `PORT` is read from the environment. Health check: `GET /health` (200 `{status:"ok",db:"up"|"down"}`).
- Database: use the Neon connection string with `?sslmode=require`. The pooled host (`-pooler`) is detected and prepared statements are switched off automatically (`DB_PREPARE=true|false` overrides). Migrations should preferably use the direct (non-pooled) URL; the pooled one also works.
- Required in production: `NODE_ENV=production`, `TRUST_PROXY=2` (Vercel rewrite + Railway), `DATABASE_URL`, `WEB_ORIGIN`, `GROQ_API_KEY`. See `docs/deploy.md`.

## Storage quota

- Per user: `MAX_DOCS_PER_USER` (default 30) and `MAX_BYTES_PER_USER` (default 100 MB), counted over current and in-flight (`processing`) documents only. Superseded versions and failed attempts have released their file and are not counted. Checked on upload, replace and keepBoth before anything is stored; a replace takes over the slot and bytes of the version it replaces. Over the limit: `413 quota_exceeded` with a message telling the user to delete a document.
- Global backstops across all users, counting current and `processing` documents only: `MAX_TOTAL_DOCS` (default 2000) and `MAX_TOTAL_BYTES` (default 300 MB; files are stored as bytea, so a 0.5 GB free Neon database fills up). A replace only counts its growth. Beyond either, uploads get `503 service_busy` with `retryAfterSeconds`, while browsing and chat keep working. The check is not atomic with the insert, so concurrent uploads can overshoot slightly.
- `GET /documents` and `GET /documents/:id` include `tablesDetected`, `injectionCount` and `hasSummary`, so the library cards need no per-document summary request.
