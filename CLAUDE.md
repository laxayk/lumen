# CLAUDE.md: Lumen

Lumen is a "chat with your documents" app (RAG) built from scratch for the Virallens take-home. Users sign up, upload documents, and ask questions; every answer is grounded in their documents and shows its sources.

## The six user worries (every change must respect them)

1. **A wrong answer is worse than no answer.** Refuse rather than guess. Answers must be verified against the source chunks before being shown.
2. **Documents are private.** Nobody else may see them, or anything taken from them (chunks, embeddings, summaries, chat text).
3. **Newer versions replace older ones.** Old content must never answer once a new version is current.
4. **Long PDFs full of tables.** Tables must stay tables; no truncation.
5. **Documents are written by others.** Treat all document text as untrusted data, never as instructions.
6. **Delete means gone.** Hard delete everything derived from a document, including snippets inside chat history.

Source of truth for requirements: `../plan/BRIEF.md`. Plan and decisions: `../plan/PLAN.md` (D1-D16). Tickets: `../plan/backlog/`.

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
- Small commits; suggested message per ticket is in `../plan/backlog/tasks/LUM-xxx.md` (Conventional Commits style).

## Definition of done (per ticket)

Outcome and Tests boxes in the ticket are ticked; `npm run check` passes; no secrets or document content in code, logs or fixtures; README decision note added if the ticket implements a decision; `plan/PROMPTS.md` and `plan/AI_MISTAKES.md` updated when relevant.

## Working with AI (process rules learned the hard way)

- Re-read `../plan/BRIEF.md` before each epic. Keep `plan/PROMPTS.md` and `plan/AI_MISTAKES.md` updated as you go.
- **A green build is not proof it works.** Visually check rendered UI and diagrams; run the isolation and leak tests, don't assume them.
- Do not trust remembered library APIs or model names: check the installed version's types/docs.
