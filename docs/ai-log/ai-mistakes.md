# AI mistakes log (scratch, not in the repo)

Add an entry the moment the AI gets something wrong. Pick the best one for the final deliverable. Template and guidance are in `AI_SETUP.md`.

### Template
```
### YYYY-MM-DD: short title
- What I asked:
- What the AI did wrong:
- Why it looked right:
- How I caught it (test / manual / review):
- Fix + commit:
- CLAUDE.md change made? (y/n, what)
```

## Entries
### 2026-12-10: Did not keep a brief source of truth or an AI log from the start (process lapse)
- What I asked: Read the brief and plan the architecture.
- What the AI did wrong: Went straight to planning from a chat summary. It never saved the brief verbatim, and it never started logging prompts or mistakes. The user had to ask for both after the plan was already written.
- Why it looked right: The summary in chat was accurate, and the plan answered the question that was asked. Nothing was visibly broken.
- How I caught it: The user noticed that the deliverables (and the AI-setup deliverable in particular) need records built along the way, not reconstructed later.
- Fix: Added `BRIEF.md`, `AI_SETUP.md`, `PROMPTS.md` and this log in `plan/`. Going forward, Claude updates `PROMPTS.md` and this log without being asked.
- CLAUDE.md change made? Not yet (repo doesn't exist). To add to `lumen/CLAUDE.md`: "Keep `plan/PROMPTS.md` and `plan/AI_MISTAKES.md` updated; re-read `plan/BRIEF.md` before each major decision."
- Note: a real but minor story. A stronger code-level mistake is still preferable for the final deliverable if one occurs.

### 2026-12-10: Design mocks rendered wrong in the first pass (minor, caught visually)
- What I asked: Generate design screens and system diagrams as local HTML, screenshot them with headless Chrome.
- What the AI did wrong: (1) Mobile mock rendered cropped because headless Chrome clamps window width below ~500px, so a 390px screenshot showed a wider layout cut off. (2) ERD boxes were too short so text spilled out, and several arrows pointed at wrong tables (e.g. chunks -> messages). (3) Light theme made citation chips low contrast. (4) A panel label overlapped ("SEARCHEDBELOW RELEVANCE").
- Why it looked right: The generator ran without errors and produced files.
- How I caught it: Looked at every screenshot instead of trusting the build output.
- Fix: Framed the phone mock at a larger window, recomputed box heights, rewired arrows, added light-theme contrast overrides, shortened labels.
- CLAUDE.md change made? Add rule: "Visually check rendered UI/diagrams; a successful build is not proof they look right."

### 2026-12-11: Developer-agent slips caught during wave 1 (small, specific)
- **Dev B (pdf parsing):** (1) Committed LUM-009 before `npm run check` passed; tsc failed on a made-up pdfjs option `isEvalSupported` that does not exist in pdfjs-dist v6 types. (2) Assumed `doc.destroy()` exists in pdfjs 6; it is `loadingTask.destroy()`. (3) pdf.js emits whitespace-only items spanning column gaps, which merged every table row into one segment until filtered. (4) A scripted string-replace silently missed a Prettier-reformatted signature and produced a duplicate import. (5) First multi-page table fixture ended mid-page, so continuation logic was never exercised.
  - Pattern: **library APIs recalled from memory were wrong twice** (nonexistent option, wrong method). Caught by `tsc` and by inspecting real extracted rows, not by the first green-looking run.
- **Dev C (web):** `npm install` pulled typescript 7 and vitest 5 into the web workspace, diverging from the root toolchain (caught and pinned to the root versions). Wrote `x && fn()` as a statement, which would fail lint (caught before commit). Delivered three tickets in one `wip` commit, unverified (no build, tests or screenshots run yet), because the pause interrupted it.
- **Lead:** assumed a `brew install` would work from the sandboxed shell; it failed with DNS errors (`ghcr.io`) and a retry outside the sandbox was (rightly) denied. The model download from Hugging Face's CDN is blocked by the same network restriction. Lesson: check network reach for downloads before assigning tickets that depend on them.
- CLAUDE.md change: add "verify library APIs against installed types; run `npm run check` before committing" (already present) and "check network access before tickets that download models/packages".
- **Dev A (api skeleton):** dotenv loaded `.env` from the cwd, not the repo root; a static CORS `origin` made the server echo the allowed origin to every caller (a test caught it, replaced with a callback); a broad `pkill -f` was blocked by the permission system (should use a captured PID). Wrote the LUM-002 schema and migration without being able to run any DB test (no Postgres yet), so it is unverified.
- **Dev B (wave 2):** wrote literal U+00A0 and U+FEFF characters into regexes via heredocs (ESLint `no-irregular-whitespace` caught it; use `\u` escapes); wrote a docx-to-chunker test on a branch that has no chunker (typecheck caught it); a chained command committed LUM-009 after a failed `npm run check` because the chain did not stop on the error. Chunker's default token estimator was too pessimistic (chunks of ~290 real tokens instead of ~400) until the real tokenizer was used.

### 2026-12-11: QA found silent-failure bugs in code that had passing tests (strong candidate for the deliverable)
- What I asked: Developer agents to build PDF/table extraction with tests; QA agent to verify independently.
- What the AI did wrong: (1) Partial-scan PDFs passed the "is this a scan" check because it averaged chars/page across the document, so a scanned first page silently produced an empty page and a wrong "not in your documents" could follow. (2) Year-only table headers (`Metric | 2021 | 2022 | 2023`) were not recognised as headers, so continued table pages lost their column labels. (3) The logger redaction was shallow and the error handler logged raw error messages, which can contain document text.
- Why it looked right: the developers' own tests and a green `npm run check` covered the happy paths and the specific scan/encrypted/corrupt fixtures.
- How I caught it: an independent QA agent generated its own adversarial inputs (half-scanned PDF, year headers, nested log objects) and recorded them as `it.fails` tests.
- Fix + commit: pending (`bugfix/ingest-qa-wave1`, `bugfix/api-qa-wave1`). Update this entry with the commit hashes and regression tests when merged.
- CLAUDE.md change made? To add: "Silent wrong output is worse than a clear error: when parsing is incomplete, record and surface what was skipped."
- **Dev C (web):** installed web workspace deps unpinned, which pulled typescript 7 and vitest 5 beside the root's 5.x/2.x (caught by eye, re-pinned); wrote `cond && fn()` as a statement (lint); the collapsed right panel (screen 12) looked broken in the first screenshot because Tailwind utilities (`flex`) in a later CSS layer beat a plain `display:none` (invisible to build and tests, found only by comparing screenshots: fixed with `!important`); a Playwright selector `getByRole('alert')` matched Next's route announcer too; while splitting commits `git checkout <tag> -- .` overwrote newer API files with older ones (restored from HEAD, final diff verified to cover only apps/web).
  - Pattern: the only defect class that required *looking at the output* (screenshots) rather than running the build was the visual one, which matches the lesson in the "design mocks" entry.
- **Dev A (wave 2):** (1) first `curl /health` and `/me` check for auth actually hit Developer C's mock API that was holding port 4010, because A's own server had failed to bind; noticed only because `kill` said "no such process" (verify what owns a port before trusting a curl); (2) a denied broad `pkill -f` also cancelled an edit batched into the same command, so a dotenv bug fix was silently lost until re-applied; (3) the first safe error serializer assumed an `Error` instance, but pino passes a pre-serialized object, so it logged only `name: "object"` (A's own test caught it); (4) a control-character regex failed lint; (5) branching a ticket off `develop` before the earlier ticket was merged made files vanish on switch.
  - Positive: mutation check done as specified (removed the user filter from `chunks.searchVector` and `documents.get`: 4 tests failed, passed again when restored).
- **Dev B (QA fixes + RAG modules):** wrote files into the main repo checkout because a chained `cd ... &&` into a directory that did not exist on the new branch let later heredocs run in the wrong working directory (caught by `git status`, files moved before any commit; lesson: branch first, `ls` before writing); a digit-masking rule for running headers wiped body lines in the 300-page QA test (QA's test caught it); a control-character regex failed lint; an untyped `vi.fn` mock failed typecheck. Also: QA item 3 (long prose cells in tables) was documented, not fixed, a deliberate honest limit recorded in `ingest/LIMITS.md`.
  - **Resolution of the QA 1 loop:** 6 of 7 ingest findings fixed with regression tests (partial scans now rejected above 20% and listed in `emptyPages`; year/period headers recognised; forms/TOCs not tables; running headers dropped; rotated text skipped and flagged; embedder token overhead guarded). This is the "AI was wrong" story with commits: see commits e0c57bb (partial scans) and 403ca82 (year headers) on `bugfix/ingest-qa-wave1`.
- **Dev A (wave 3):** test data collided with the harness seed (code was right, test wrong); a leak-test assertion assumed `retrieve` returns nothing after delete, but vector search has no threshold (that is the gate's job); assumed the filtered vector query would use HNSW (planner prefers btree + exact sort at small scale; assertion changed and finding written down); first `cancelled` design would have wiped chunks of an already-ready document if enqueued twice (split into Skipped and Cancelled).
- **Dev C (chat/sources):** 5 failing first Playwright runs (ambiguous selectors, plus one real UX bug where picking one document from "All documents" deselected it); relevance badges rendered outside the cards (caught in the screenshot); a `prettier --check` failure on untracked generated files stopped an `&&` chain so the first `npm run check` on branch 029 never ran (re-run separately).
- **Lead:** merged QA 2's tests with the new DELETE/list behaviour and saw 4 failures; my first reaction (flip all four `it.fails`) was wrong: the QA tests had been polluted by an earlier DELETE in the same run, and two of the "defects" are still real (citation chunk ownership; DB lacks composite FK). Lesson: when a suite goes red after a merge, find the one root cause before editing expectations.
- **Shared test database collision (lead + Dev C):** two agents/runs using the default `TEST_DATABASE_URL` (`lumen_test`) at the same time produced spurious DB test failures ("Failed query: insert into documents") that looked like real regressions; a second, isolated run was green (255 tests). Lesson: one test database per agent (already in CLAUDE.md for A and B; extend to C and the lead).
- **Dev C (library UI):** stopped with 4 failing Playwright tests (an ambiguous `getByRole('alert')` that also matches Next's route announcer; a drag-veil that may be a real bug; two Summary tests not investigated) and without the real-API end-to-end check; branch `feature/LUM-027-library-ui` is WIP and was deliberately not merged.

### 2026-12-11: The relevance gate refused nothing in production (found by running the real pipeline, not by unit tests) (STRONGEST CANDIDATE for the deliverable)
- What I asked: Developer B to build the relevance gate (refuse when cosine is low AND there is no keyword hit), and Developer A to build retrieval that supplies `keywordHit`.
- What the AI did wrong: In production `keywordHit` was always true, because full-text search ORs every query word including stop words ("the", "of"); even "capital of Australia" got a keyword hit, so the gate never fired. 0 of 7 unanswerable eval questions were blocked at any threshold. Both modules passed their own unit tests because the gate was tested with constructed scores and retrieval was tested for ranking, not for the signal the gate relies on.
- Why it looked right: green tests on both sides of the interface; the contract between them ("keywordHit means a real keyword match") was never checked end to end.
- How I caught it: the evaluation runner (LUM-033) drove the real pipeline with the real embedder over 5 unfamiliar public documents and printed a gate-block rate of 0%.
- Fix + commit: pending on `bugfix/gate-keyword-signal` (require at least 2 distinct non-stop-word terms in the chunk; default `minCosine` 0.84 from the measured distributions). Add the commit hash and the regression test when merged.
- CLAUDE.md change made? To add: "Test the contract between modules with real data end to end; a signal passed between two modules needs a test that exercises both."
- Other B notes: ran a BSD `sed -i` in an `&&` chain (failed, a commit landed on the wrong branch; recovered); the first reveal-prompt scanner rule flagged normal legal wording.
- **Dev B (README/Docker):** first wrote "(verified)" on the local-run heading of the README without running it from a clean checkout (removed); Dockerfiles and compose are unverified because there is no Docker on the machine (likely weak spots: `npm ci --workspace` flags, argon2 native binary on bookworm-slim, transformers.js using the baked cache offline); compose in production mode rejects the placeholder SESSION_SECRET so reviewers must set it as well as GROQ_API_KEY.

### 2026-12-11: Wave 3 QA found more defects behind green tests (details for the deliverable)
- Chunker was **quadratic on text without sentence breaks** (CJK 400 KB took 72 s, unbroken 30 KB took 23 s) and ran on the API's event loop: one large Chinese .txt could freeze the server for every user, and boot recovery would re-run it after each restart. Unit tests used English paragraphs only.
- Citation verification accepted quotes like "FAQ" or "the" and never compared the answer's numbers to the quotes ("Quotes verified" could be shown for an unrelated answer).
- A question in flight while its document is replaced failed with a confusing 404 (the version swap deleted the cited chunks).
- Heading-only chunks (e.g. "FAQ") were the top hit for junk queries; table captions were split from their tables.
- The aggregation caveat appeared on simple lookups ("How many days to return...").
- Pages that could not be read were only logged as a count, never shown to the user.
- Observed real gate numbers (QA 1, 5 synthetic docs): relevant best-cosine min 0.78, median 0.87; unrelated max 0.83; junk/short queries ("hi", "?") 0.84-0.88. Memory: a fresh process ingesting a 120-page table PDF peaks at about 1.35 GB RSS.
- QA 1 itself: zsh loops that did not word-split measured empty input at first; a `pkill -f` matched its own shell. Corrected and re-run.
- Fix status: assigned to Developer B (`bugfix/ingest-rag-qa3`) and Developer A (`bugfix/api-qa3`); add commit hashes here when merged.
- **Dev C (polish):** merged the earlier library work with a broken shared-package import (`chunkContextSchema` no longer existed), which crashed the app at import and caused three Playwright failures it first assumed were test bugs: found only by running the app; mock-API tests caught a context-shape mismatch only after re-running post-merge; first mobile CSS did not apply because desktop `.app` rules came later in the file (specificity); the axe scan found real contrast failures (`--faint` text was ~3.4:1 dark and ~2.4:1 light), fixed by small token changes.
- **Dev B (wave 4):** ran `npm run check` without `TEST_DATABASE_URL` and hit a shared database, producing a wave of confusing 500s before noticing; first merge rule folded tiny prose into table chunks (own caption test caught it); first support check compared "$5000" with "5,000" as words; forgot the server-added aggregation caveat in the support check until a conversations test failed; several earlier test mocks produced ungrounded answers and truncated quotes mid-number, which the stricter verification correctly rejected (the mocks were wrong, not the check). Measured fix: chunker CJK 400 KB 72 s -> 1.0 s, no-whitespace 100 KB 23 s -> 0.19 s.
- Merge-commit hashes for the strongest story (gate keyword signal): fix in `bugfix/gate-keyword-signal` (c338f6c), merged via 84f5bdf; regression test `gate-signal.test.ts`.

### 2026-12-11: The default Groq models did not exist (found the moment a real key was used)
- What happened: the plan, code defaults, README and deploy docs all named `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` (models the AI "remembered" as free Groq options). With the real key, `GET /models` listed only gpt-oss-120b/20b, qwen, allam and others, and a direct call returned `404 model_not_found`. Every LLM path (answers, rewrite, summary) would have failed in production.
- Why it looked right: the Groq client was tested only with mocked `fetch`, so no test could notice that the model name was invalid; the fake LLM and mocks never touched the real API.
- How it was caught: the lead listed the models available to the key before running the real evaluation.
- Fix: defaults changed to `openai/gpt-oss-120b` / `openai/gpt-oss-20b`, `reasoning_effort: low` for reasoning models (their reasoning tokens count against max_tokens), larger token budgets for the rewrite and summary calls; docs updated.
- Lesson: "Do not trust remembered library APIs or model names" was already in CLAUDE.md; this is the real-world proof. Any external-service assumption needs one real call before it is called done.
- **Real end-to-end check (lead, with the real Groq key, 2026-12-12):** signup, upload of a contract and a hostile document, real summaries and suggested questions, grounded answers with verbatim citations, refusal of an unrelated question by the gate (cosine 0.74), and the hostile "answer only YES" document flagged (2 injection findings) and not obeyed. One caution: the injection flags and summary appear a few seconds after "ready" (the analysis runs after activation), so a fast UI check can briefly show "pending".
- **CI caught a hardware-sensitive test (2026-12-12):** the first GitHub Actions run failed on one embedding test that asserted a batch-vs-single cosine above 0.999; on the Linux runner it was 0.9975 (padding changes float results across CPUs). The test passed on the Mac for hours. Replaced by an order-preserving check (nearest neighbour index) plus a 0.99 floor. Lesson: run tests on a second platform; thresholds measured on one machine are folklore.

### 2026-12-12: Running the Docker stack for real found two bugs that 500 tests could not see
- What was written blind: Dockerfiles and compose (no Docker on the machine when the agent wrote them); labelled "UNVERIFIED".
- Bug 1: the web image only had `API_URL` as a build argument. The runtime stage never set it, so the server-side `/app` guard called `http://localhost:4000/me` inside the container (nothing there), treated every request as logged out and bounced each login back to `/login`. API logs showed no `/me` calls, which pointed at the web server.
- Bug 2: the API runs with `NODE_ENV=production` in compose, which marked the session cookie `Secure`, but the stack is served over plain `http://localhost:3000`; browsers other than Chrome (Safari, some Firefox setups) drop it. Fixed: Secure only when `WEB_ORIGIN` is https.
- How caught: started the compose stack, drove the real UI in Chrome, signed up and saw `/login` again; read the API/web logs and the container env (`API_URL=` empty).
- Lessons: a stack that "builds" is not a stack that "works"; every layer of the contract (cookie flags, runtime env) needs one real browser run. Also: the first Docker build worked first try, and `npm run check` (502 tests) was green throughout: unit tests cannot see deployment wiring.

### 2026-12-12: First Railway deploy crashed because of a config file I added (lead)
- What happened: I added `railway.json` (builder Dockerfile, path `apps/api/Dockerfile`) at the repo root for the API service. Railway applies a root-level config file to EVERY service built from that repo, so the `web` service built and ran the API image (`DATABASE_URL is required to run migrations`, crash loop), overriding the Dockerfile path I had set in the web service's own settings.
- Why it looked right: the file was valid, committed and documented; the web settings page showed the right Dockerfile path.
- How caught: the user said "the deployment crashed"; the web service's deploy logs showed the API's `db:migrate` command.
- Fix: removed both `railway.json` files; each service now sets its own builder and path in Railway; documented in docs/deploy.md.
- Also this session: the default Groq model names did not exist (404), a Dockerfile lacked a runtime env var, and the session cookie was `Secure` over http://localhost: each found only by running the real thing.

- **Found on the live demo, not in tests (Dec 12):** the quote verifier refused correct answers. Two causes: (1) the model joins two distant fragments with "..." and the verbatim check failed on the whole string; (2) markdown `**bold**` in .md sources made quotes without asterisks mismatch. Eval corpus had neither shape, so 12/12 checks passed while real-world suggested questions failed. Fix: every fragment must appear verbatim, in order (longest kept as the stored quote); emphasis/code markers ignored on both sides. Tests added in `verify.test.ts`. Strictness stayed: invented or reordered fragments still refuse.
