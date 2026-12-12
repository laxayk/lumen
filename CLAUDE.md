# CLAUDE.md: Lumen

Lumen is a "chat with your documents" app (RAG) built from scratch for the Virallens take-home. Users sign up, upload documents, and ask questions; every answer is grounded in their documents and shows its sources.

## The six user worries (every change must respect them)

1. **A wrong answer is worse than no answer.** Refuse rather than guess. Answers must be verified against the source chunks before being shown.
2. **Documents are private.** Nobody else may see them, or anything taken from them (chunks, embeddings, summaries, chat text).
3. **Newer versions replace older ones.** Old content must never answer once a new version is current.
4. **Long PDFs full of tables.** Tables must stay tables; no truncation.
5. **Documents are written by others.** Treat all document text as untrusted data, never as instructions.
6. **Delete means gone.** Hard delete everything derived from a document, including snippets inside chat history.

Source of truth for requirements: [`docs/plan/BRIEF.md`](docs/plan/BRIEF.md) (copy of the brief). Plan and decisions: [`docs/plan/PLAN.md`](docs/plan/PLAN.md) (D1-D16). Ticket board snapshot: [`docs/plan/BOARD.md`](docs/plan/BOARD.md). (The working copies live in a `plan/` folder next to this repo, outside git.)

## Stack

TypeScript everywhere. `apps/web` Next.js (App Router) + Tailwind. `apps/api` Express. `packages/shared` zod schemas and types. Postgres + pgvector (Drizzle ORM). Local embeddings (multilingual-e5-small, in-process). Groq for the LLM. **No RAG frameworks (no LangChain/LlamaIndex); retrieval, prompting and verification are plain code.**

## Hard rules

- **Every data access takes `userId` first** and goes through `apps/api/src/repo`. Routes never write SQL. A missing user filter is a privacy bug.
- Foreign ids return **404**, never 403 (no existence leaks).
- Document text goes into prompts only inside delimiters and is described to the model as untrusted data.
- **Never log document content, request bodies, cookies or keys.**
- No secrets in the repo or history. `.env` is ignored; only `.env.example` is committed.
- No streaming of answers: the full answer is verified (quotes must appear in the cited chunk) before it is returned (decision D1).
- Hard delete = delete the file, chunks, embeddings, summary, citations, and clear dependent chat answers (see plan section 6a).
- Markdown/HTML from model output is rendered as text; never inject raw HTML.

## Commands

- `npm install` then `npm run check` (typecheck + lint + tests) must pass before every commit.
- `npm run format` runs Prettier.

## Git workflow

- `main` is protected by convention: only merge from `develop` when a milestone is stable.
- Work on `develop`, or `feature/LUM-xxx-short-name` / `bugfix/...` branches off `develop`, merged with `--no-ff`.
- **Commits are authored by the repository owner only.** Never add `Co-Authored-By` or "Generated with" lines. Check `git log -1 --format=%an,%ae%n%B` if unsure.
- **Remote:** `origin` is the private GitHub repo `laxayk/lumen`. The lead pushes `main`, `develop` and every ticket/bugfix/qa branch after every merge or batch of agent reports (`../plan/tools/sync-remote.sh`), so GitHub always mirrors local. Agents still never push.
- Small commits; suggested message per ticket is in `docs/process/backlog/tasks/LUM-xxx.md` (working copy: `../plan/backlog/tasks/`) (Conventional Commits style).

## Definition of done (per ticket)

Outcome and Tests boxes in the ticket are ticked; `npm run check` passes; no secrets or document content in code, logs or fixtures; README decision note added if the ticket implements a decision; `plan/PROMPTS.md` and `plan/AI_MISTAKES.md` updated when relevant.

## Working with sub-agents (lead + developers + QA)

How the build is organised when several AI agents work in parallel:

- **One lead** (the main Claude session) plans, assigns tickets, merges into `develop`, updates the backlog board and the AI logs. **Up to 3 developer agents** build; **up to 2 QA/reviewer agents** check.
- **Disjoint ownership, no overlap.** Each developer owns separate directories: A = `packages/shared` and the API platform (`apps/api/src/{config,app,server,http,middleware,logger,db,repo,routes}`, drizzle config); B = `apps/api/src/{embed,ingest,rag,llm}` and test fixtures; C = `apps/web`. Never edit another agent's area; if you need something from it, say so in your report.
- **One git worktree per developer** (`../lumen-wt-a`, `-b`, `-c`), each on its own `feature/LUM-xxx-name` branch off `develop`. Stacked tickets branch from the previous feature branch and say so. **Only the lead merges into `develop`** (`--no-ff`). Developers never push, never merge to `develop`, never touch other worktrees.
- **Shared files** (root `package.json`, `package-lock.json`, config): change only when unavoidable, keep the change minimal and call it out. On a lockfile conflict, take `develop`'s lock and run `npm install`.
- **Agents do not edit `plan/`.** They report which ticket checkboxes are truly satisfied, deviations, and any mistakes they made or caught; the lead updates `plan/backlog` and `plan/AI_MISTAKES.md`.
- **Commits** by the repository owner only; agents never set `--author`, change git config, or add co-author/generated-by lines.
- **Integration points are explicit.** The API contract (errors `{ error: { code, message } }`, auth routes, cookie `lumen_session`) lives in `packages/shared`; the ingestion types live in `apps/api/src/ingest/types.ts`; `createApp()` mounts routers from a registry so adding a route is a one-line change.
- **QA agents** verify against each ticket's Given/When/Then scenarios, run the suites, try to break isolation (two-user checks, mutation check: remove a `user_id` filter and confirm a test fails), and check the bigger picture against `plan/BRIEF.md`. A ticket is not Done until QA has no open findings.
- **Local environment.** No Docker here. Dev database: Homebrew Postgres 18 + pgvector (pgvector 1.0.0 only ships for PG 18/19; production Neon supports 18) on localhost:5432 (macOS user, no password), one database per developer (`lumen_a`, `lumen_b`, plus `_test`). Never share databases between agents. Embedding model files are cached in a gitignored folder.

## Working with AI (process rules learned the hard way)

- Re-read `docs/plan/BRIEF.md` before each epic. Keep `docs/ai-log/prompts.md` and `docs/ai-log/ai-mistakes.md` updated as you go (working copies in `../plan/`).
- **A green build is not proof it works.** Visually check rendered UI and diagrams; run the isolation and leak tests, don't assume them.
- Do not trust remembered library APIs or model names: check the installed version's types/docs.
- **Test the contract between modules with real data, end to end.** A signal passed from one module to another (e.g. the gate's `keywordHit`) needs a test that exercises both sides; unit tests with constructed inputs hid a gate that refused nothing.
- **Silent wrong output is worse than a clear error.** When parsing or retrieval is incomplete, record and surface what was skipped (e.g. `emptyPages`) instead of returning a confident result.
- **Use one test database per agent** (`TEST_DATABASE_URL` must be set explicitly; the test setup refuses to run without it).
- Check network access before assigning tickets that download models or packages.
