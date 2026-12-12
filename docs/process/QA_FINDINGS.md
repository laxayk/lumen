# Open QA findings (carry-over list)

Routing: findings go to the owning developer as small `bugfix/...` branches. Tests for confirmed ones are already in `develop` as `it.fails` (flip to `it` when fixed).

## From QA 1 (wave 1): status
- Fixed with regression tests: partial scans, year/period headers, forms/TOCs, running headers, rotated text, embedder overhead, log redaction, error logging, placeholder secret.
- Documented limit, not fixed: tables with long prose cells (`apps/api/src/ingest/LIMITS.md`).
- Still open: embedding RAM note and Dockerfile bake-in (LUM-013 outcome; do at deploy time, LUM-035/036).

## From QA 2 (wave 2, PARTIAL review, paused): confirmed (tests exist in `qa-wave2-isolation.test.ts`)
1. `repo/documents.ts activateVersion`: does not check the target is the newest version; re-activating an older one (e.g. restart re-queue) deletes the newer version's chunks and file. Also no partial unique index on `(user_id, name) WHERE is_current`. Owner: A. Fix before/with LUM-014/023.
2. `repo/citations.ts addMany`: checks the document's owner but not the `chunkId`'s owner/document, so a citation can point at another user's chunk. Owner: A. **Fix before LUM-021** (privacy).
3. `repo/conversations.ts create`: malformed scope id throws raw Postgres 22P02 (500, not 404). Validate with zod/uuid shape. Owner: A.

## From QA 2: observed in code, NOT yet reproduced (confirm before treating as defects)
- DB does not tie `chunks.user_id` / `message_citations.user_id` to the document owner (no composite FK): isolation relies only on the repo layer (consider composite FK or RLS as second net).
- `SESSION_SECRET` is never used by code; `NODE_ENV` defaults to development, so if the host does not set `NODE_ENV=production`, Secure cookies and `trust proxy` are silently off (add a startup warning; set it on Railway).
- Rate limiting: successful signups unthrottled; no per-user storage quota; login and signup share one limiter; behind Vercel rewrite then Railway, `req.ip` may be the proxy's address so everyone shares one bucket.
- Upload race: no unique key on `(user_id, sha256)`; concurrent identical uploads may 500 instead of 409.
- `cleanFileName` truncation can strip the extension; UTF-16 `.txt` rejected (NUL bytes); bidi override chars in filenames not stripped.
- `toOrTsQuery` has no per-token length cap; combining-mark scripts may be split by the tokenizer.
- No `Cache-Control: no-store` on authenticated JSON; expired sessions never purged; password minimum counts UTF-16 units.
- docx/pdf type checks are shallow (zip bomb passes the type check; relies on ingest limits).

## QA 2 not yet covered (resume list)
Mutation check on 3+ `user_id` filters; auth (cookie flags, fixation, forged/expired, timing, X-Forwarded-For, CORS, email normalisation); upload attacks (names, spoofing, 10 MB boundary, 0 byte, multipart edge cases, concurrent duplicates); FTS/SQL injection on `searchText`; log-leak test with real capture; secrets grep of repo and git history; per-ticket Given/When/Then verdict table.

## QA 2 final report (wave 2): verdicts and what is left (2026-12-11)
- ACCEPT: LUM-002, 023, 024, 025. ACCEPT WITH NOTES: LUM-005, 007, 008, 021.
- Fixed since (by Developer A): successful-signup throttling (separate limiter), concurrent identical uploads (unique index + 409), filename extension/bidi, no-store, UTF-16 text, Devanagari tokenizer, password max 256, TRUST_PROXY. Their `it.fails` markers were flipped to normal tests.
- Mutation check: 52 `user_id` filter mutations, 23 caught by existing tests, 29 survived; 9 were real gaps and QA added tests that now catch them; 7 remaining survivors are equivalent/redundant (a double mutation is needed to matter).
- Secrets scan of all commits: clean. Real log capture: no passwords, tokens, filenames, document text or internals. `/health` returns only status and db.
- STILL OPEN: **F3 no per-user storage quota** (about 200 MB/min per account possible; with unlimited signups could fill the Neon free tier): owner A. **F7 answer prose is not verified, only that one quote exists** (an injected model can answer "PWNED..." with one valid citation): owner B (add a support check between answer text and cited quotes) and name it as a README risk.
- Not tested by QA 2: real server with real Groq, real proxies (Vercel+Railway cookies), zip-bomb through the real docx parser, web UI XSS rendering (covered by C's test), Neon backups, prod-mode CORS.
- Process finding F1: agents with old code fell back to the shared default `lumen_test` DB and reset it under other runs; A's global setup now removes the fallback (merged), so every agent must merge develop.
