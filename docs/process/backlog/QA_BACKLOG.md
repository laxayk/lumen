# QA backlog (minor and trivial findings, deliberately deferred)

Rule (decided 2026-12-11): developers focus on completing functionality and on high/major QA findings. Minor, trivial and nit findings go here and are done later, if time allows. QA agents drop new minor findings in `qa-inbox/<agent>.md`; the lead merges them below.

Severity guide: **blocker/major** = fix now (assign to a dev). **minor/nit** = this file.

## Deferred items (from earlier QA rounds)
| ID | Sev | Area | Item | Source |
|---|---|---|---|---|
| QB-001 | minor | ingest | Tables with long prose cells (contract clause tables) fall back to flat text; wrapped continuation lines not tied to their row (documented in LIMITS.md) | QA1 w1 #5 |
| QB-002 | nit | md | Markdown setext headings (`===`) not recognised; docx/txt always page 1 so every citation says page 1 | QA1 w3 #12 |
| QB-003 | minor | api | docx/pdf type checks are shallow (zip bomb / polyglot pass the upload type check; ingest limits protect) | QA2 |
| QB-004 | nit | api | Env validation messages for enum fields; HSTS over plain HTTP in dev | QA1 w1 #11 |
| QB-005 | minor | embed | Real Groq output not yet tested against the answer-support check thresholds (34% per sentence, 50% overall): recall balance unverified | Dev B |
| QB-006 | minor | docker | Dockerfiles/compose never built or run (no Docker on the machine) | Dev B |
| QB-007 | minor | web | `lowConfidencePages` wording never seen from the real API; `documents_changed` retry never seen against the real API | Dev C |
| QB-008 | nit | web | Cold-start Playwright flake on first auth test; `N` dev badge in screenshots; small design deviations (Chats sidebar section, lighter `--faint` for AA) | Dev C |
| QB-009 | minor | api | `tsx` runs TypeScript in production (no build step); larger image/slower cold start | Dev A |
| QB-010 | minor | ingest | Parsing/chunking run in the API process (a synchronous CPU loop in a library call cannot be interrupted by the timeout; worker thread not built) | Dev A |
| QB-011 | nit | eval | Eval set is small (20 cases, 5 documents); real-LLM eval not run; gate default 0.84 not final | Dev B |
| QB-012 | nit | repo | `delete` removes every version stored under one name (documented); UI says so | QA2 |

## From QA 3 (functional, phase 1, 2026-12-11)
| ID | Sev | Item |
|---|---|---|
| QB-013 | minor | signup: "password1234" (a top-10 common password) is accepted; only length is checked (sign up with password1234) |
| QB-014 | minor | summary/injection: injection card shows two overlapping cards for one sentence and the quoted window starts mid-word ("ays. Liability...", "Ter") (upload injection.txt, open Summary) |
| QB-015 | nit | replace dialog: "1 pages" instead of "1 page" (replace any 1-page doc) |
| QB-016 | nit | replace dialog: tiny files show "0.0 MB" (replace a small txt) |
| QB-017 | minor | library: failed-replace note "v2 couldn't be processed..." has no dismiss and persists across reloads (replace a ready PDF with a scanned PDF) |
| QB-018 | nit | drag veil: headline "Drop to add to your library" ghosts over the blurred "Ask your documents" text underneath (dispatch dragenter, light theme) |
| QB-019 | nit | library: hostile filename "<script>alert(1)</script>.txt" is stored as "script>.txt" (silent rename; safe, but user is not told) (upload that name) |
| QB-020 | nit | library: header count (20) includes failed docs while chat scope says "17 ready"; reads as a mismatch (upload 3 failing files) |
| QB-021 | nit | summary tab without key: "We couldn't write one for this document right now" does not say why (no GROQ key); fine in prod, vague in a keyless demo (open Summary with no key) |
| QB-022 | nit | dev only: Next dev badge "N" overlaps the mobile tab bar and sidebar user card; absent in prod build (390px viewport on next dev) |
| QB-023 | nit | whitespace-only .txt shows "This document has no readable text." (good) but the card keeps a Remove icon only after reload? not verified |

## From QA 4 (release readiness, 2026-12-11)
| ID | Sev | Item |
|---|---|---|
| QB-024 | minor | readme: "Node 22+" but root package.json engines says ">=20" (Dockerfiles use 22); align. |
| QB-025 | minor | readme/env: README says to put API_URL in the root .env, but `next dev` reads only apps/web/.env*; with non-default ports the proxy still goes to localhost:4000 (500 on /api/*). Pass API_URL in the shell or add apps/web/.env.local to the instructions. |
| QB-026 | minor | readme/env: .env.example DATABASE_URL uses user postgres:postgres, which fails on Homebrew/Postgres.app installs without that role; mention using your own role (e.g. postgres://localhost:5432/lumen). |
| QB-027 | minor | readme: pgvector minimum version not stated; retrieval relies on hnsw.iterative_scan (pgvector >= 0.8) so the user filter does not starve the HNSW index; older pgvector silently degrades multi-user recall. |
| QB-028 | minor | first-run ux: first upload on a clean clone downloads the 118 MB model (about 4 minutes on this network) while the card says "Embedding page 3 of 3"; warm the model at API boot (fire and forget, log "downloading embedding model") and/or show a "preparing the embedding model" progress label. |
| QB-029 | minor | first-run ux: `npm run check` on a clean clone silently skips 5+ model-dependent tests (embed.test, chunker, ingestion-e2e) because the model is not cached yet; print a one-line hint or run `npm run eval:download`-style warm step in README. |
| QB-030 | minor | docs: apps/api/NOTES.md still says NODE_ENV enables "the check that rejects the .env.example placeholder SESSION_SECRET" (SESSION_SECRET was removed) and "When a summary route exists, add it to ISOLATION_CASES" (they exist). |
| QB-031 | minor | docs: apps/api/src/rag/gate.ts header still says "DEFAULTS ARE PLACEHOLDERS" while 0.84 comes from the eval. |
| QB-032 | minor | tickets: LUM-010 (README limitations), LUM-013 (RAM measured, model baked), LUM-015, 017 (EXPLAIN), 030, 031, 032, 033, 034 have unticked Outcome boxes although the work exists in develop; tick or annotate before calling them Done. LUM-032/033 asked for results in docs/ (docs/eval.md, docs/ injection run); results live in apps/api/eval/REPORT.md only and no real-LLM injection run is recorded. |
| QB-033 | minor | ui: the "New chat" button shows a command-K hint but no key handler exists (no command palette); remove the hint or build the handler. |
| QB-034 | minor | ui: no 401 handling after the session expires or is purged while the app is open (library polling and chat show generic errors instead of redirecting to login). |
| QB-035 | minor | ui: failed document card (scanned.pdf) shows the reason but no visible remove action in the library at rest (LUM-027 scenario "reason and a remove action"); check it is reachable by keyboard and touch. |
| QB-036 | minor | api: no startup log line when GROQ_API_KEY is missing (LUM-036 scenario asks for a clear API log message); add logger.warn in server.ts. |
| QB-037 | minor | api: POST /documents/:id/summary/retry returns the same body whether it failed from rate limit or unavailability (no retryAfterSeconds / reason), so the UI cannot say "try again in 30 s". |
| QB-038 | minor | api: storage quota check is not atomic with the insert (documented), and failed document rows are uncounted and unbounded (20 uploads/min of scans per user). |
| QB-039 | minor | deploy: railway.json uses builder NIXPACKS (Railway now defaults to Railpack); and buildCommand "npm ci" duplicates the install phase. Verify on the first deploy. |
| QB-040 | minor | docker: api image keeps devDependencies and copies test-fixtures, eval and tests into the runtime image (size only); migrations run twice at start (CMD runs db:migrate and then `npm run start`, which migrates again). |
| QB-041 | nit | repo: 9 npm audit findings (2 critical) are all in dev tooling (vitest/esbuild/tinypool); not shipped, but a reviewer running `npm install` sees them. |
| QB-042 | nit | api: express-rate-limit deprecation warning on every start (default export); use the named export. |
| QB-043 | nit | docs: CLAUDE.md references ../plan/* files that are not in the repository (dead links for a reviewer); AI setup lives only in plan/ until LUM-038 lands. |

## From QA 3 phase 2 and QA 4 re-verification (2026-12-12)
| ID | Sev | Item |
|---|---|---|
| QB-044 | minor | chat: "Show what I searched" on an older refusal shows the CURRENT conversation scope, not the scope used when asked (ask in scope A, refused, change scope, reopen: label changes) |
| QB-045 | minor | upload: dropping more than 20 files at once accepts 20 and rejects the rest with one toast "uploading too fast, try again in 60 seconds"; rejected files are not queued or retried (drop 26 txt files) |
| QB-046 | nit | chats: conversations whose cited document was deleted fall back to the title "New chat" after reload, so several unlabelled chats pile up in the sidebar (ask, delete cited doc, reload) |
| QB-047 | nit | chats: deleting a conversation is immediate, with no confirmation, toast or undo (hover row, click trash) |
| QB-048 | nit | chat: follow-up "What about the deposit?" is refused in fake mode (no query rewriting in the demo model); only checkable with real Groq |
| QB-049 | nit | rate-limit: during a burst, the questions that got a 429 disappear from the thread (only the last shows the "busy" card) (send 13 questions fast) |
| QB-050 | nit | re-verified still present on develop 22add32: common password accepted, duplicate injection cards, "1 pages", "0.0 MB", veil ghosting not rechecked |
| QB-051 | minor | readme (re-check): lines 5-7 still say "AI setup: pending, docs/AI_SETUP.md is not in the repository yet" although docs/AI_SETUP.md, docs/ai-log/ exist; link them. Deployed URL and demo video are still placeholders (expected until LUM-035 and the video). |
| QB-052 | minor | readme (re-check): "The first upload downloads the embedding model" is stale now that the API warms the model at start; say "the API downloads it at first start (about 120 MB)". |
| QB-053 | minor | readme: the storage limits (30 documents / 100 MB per user, 300 MB total) are not in the README, only in NOTES.md, deploy.md and .env.example; a reviewer who uploads 31 files gets 413 quota_exceeded with no README hint. |
| QB-054 | minor | docs: docs/AI_SETUP.md "What I would still do" says the real-LLM evaluation has not been run, which contradicts the README and REPORT.md (10/12 answered, 7/7 refused); apps/api/eval/REPORT.md header (line 5) still says the LLM was a fake and "rerun with GROQ_API_KEY" before the real-run section. |
| QB-055 | minor | docs: CLAUDE.md still links ../plan/BRIEF.md, ../plan/backlog, ../plan/tools/sync-remote.sh, plan/PROMPTS.md (outside the repo); point to docs/plan/ and docs/ai-log/. docs/plan/PLAN.md still says "The git repo lives in ../lumen" and docs/plan/BOARD.md is a stale snapshot. |
| QB-056 | minor | compose: docker-compose forces NODE_ENV=production so LLM_MODE=fake in .env makes the api container exit at start (by design, schema message); README docker section should say a real GROQ_API_KEY is required there (no demo model in compose). |
| QB-057 | nit | web: AuthForm/login `next` open-redirect hardening should also strip control characters; proxy.ts only builds next from a pathname so only hand-crafted links are affected. |
| QB-058 | major | live demo: suggested questions often refused (2 of 5 on a stylised PDF, 2 of 5 on PLAN.md). Causes found: ellipsis-joined quotes and markdown markers (fixed and live on main); gate cutoff 0.84 refuses answerable questions scoring 0.80-0.84 (e.g. "components of the architecture"); not fixed, calibrated trade-off |
| QB-059 | minor | web: refusal panel shows "relevance 0.84 needs 0.84 to answer" (rounded) when the true score is just below; show 3 decimals or hide the label |
| QB-060 | minor | docs: deploy.md step 1 still describes a root railway.json that was deleted |
| QB-061 | major | external review 2026-12-12 #2: library card missing after an upload until reload (one refresh call, polling only while processing). Verified plausible, FIXED: retry the list a few times after a new upload (`use-library.ts`); e2e 41/41 green. Not reproduced against the live API |
| QB-062 | major | external review #1: questions needing two documents refused (gate passes, combined answer fails verification). Verified as a known limitation, NOT fixed (needs question splitting; too risky in the last hours). Documented as README risk 12 |
| QB-063 | minor | external review #3: Hinglish question gave a red "Something went wrong" once. Not confirmed: unparsable model output already degrades to a refusal; a red error means the provider call failed (Groq limits/timeouts), which should not be disguised as a refusal. Not changed |
| QB-064 | minor | external review #4: GET /documents 500 while processing, seen twice on a cold first ingest. Route code reviewed, no fault found, not reproduced; possibly linked to QB-061. Open, needs logs from the next occurrence |
| QB-065 | nit | external review #6: stale comments fixed (8 -> 6 chunks, "UI surfacing" hedge, api.ts TODO, ai-log headers). The NOTES.md claim was wrong: `security-isolation.test.ts` exists |
| QB-066 | nit | external review #7-#12 (topics column, yes/no gate, CSRF token, filename decoding, tsx in production, mock-API e2e): accepted as known limits, listed in README risk 13 |
| QB-067 | minor | web: the "Only you can see this" topbar pill wrapped onto two lines and spilled out of its 20px border (reported by the owner from a screenshot). FIXED: `.badge` is now `white-space: nowrap; flex-shrink: 0`, with an e2e regression test at 1000px width |
| QB-068 | nit | CI: the light-theme axe scan failed once on main with a false "document-title" violation (scan ran before Next set the title after a client navigation; the same commit passed on develop). FIXED: `scan()` waits for a non-empty title first |
| QB-069 | nit | CI: `npm ci` failed once on develop with ETIMEDOUT/ENETUNREACH to the registry (runner network, not code). Re-ran; added fetch retries to the workflow |
