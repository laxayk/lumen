# Lumen: Plan (ViralLens take-home: Chat With Your Documents)

> Planning notes only. The git repo lives in `../lumen`. Keep this folder out of it.
> Source of truth for requirements: `BRIEF.md`. Re-read it before major decisions.
> Revision 2: aligned with the brief after a coherence check (see section 11).

## 0. Logistics

- Role: Full Stack Engineer at Virallens. Brief sent by the Virallens talent team Singh, Dec 10, 2026 (~06:26 UTC).
- **Deadline: 48 hours, about Dec 12, 06:26 UTC (~11:56 IST).** Submit by replying to the same email thread.
- Stack required: TypeScript everywhere, Next.js + Tailwind frontend, Express backend. Everything else is free choice.
- No ready-made "chat with your docs" product or template. **We use no RAG frameworks (no LangChain, no LlamaIndex): retrieval, prompting and verification are plain code.** No secrets in the repo.

### Submission checklist

- [ ] Repo with meaningful commit history (authored by me only)
- [ ] A way to run it: deployed URL (primary) **and** one command (`docker compose up`)
- [ ] README (grown with each subtask, not written at the end): how to run, how it works, decisions/trade-offs, what was NOT built and why, biggest risks
- [ ] AI setup: CLAUDE.md / prompts used + **one place the AI was wrong and how I caught it** (see `AI_SETUP.md`)
- [ ] Demo video: short demo, then the one decision I'd defend hardest (see D9)

---

## 1. Requirements hidden in the user quotes

| User quote                                                                                 | What it implies                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| "A wrong answer is worse than no answer."                                                  | Grounded answers only; refuse when unsupported; verify citations.                                                                   |
| "I need to see where each answer came from." (implied)                                     | Citations on every answer with doc, version, page and passage.                                                                      |
| "My documents are private. Nobody else should ever see them, or anything taken from them." | Strict per-user isolation across docs, chunks, embeddings, summaries, chats, caches. Honest disclosure of the third-party LLM (D5). |
| "I often upload a newer version... can't have answers from the old one."                   | Versioning / replace-on-upload; old content never retrievable.                                                                      |
| "Long PDFs full of tables, not neat text."                                                 | Table-aware extraction; long-doc handling; no truncation; honest limits on numeric aggregation (D7).                                |
| "Half my documents were written by other people."                                          | Prompt-injection defence; summary and injection warning per doc.                                                                    |
| "When I delete something, I expect it to be gone."                                         | Hard delete of everything derived from the document (section 6a).                                                                   |

## 2. Edge cases to cover

- Scanned/image PDFs (no text layer), password-protected, corrupt, empty, huge, unsupported types, **non-English** (supported via multilingual embeddings, D3)
- Size/type limits; failed mid-processing leaves no partial chunks
- Statuses: uploading, processing, ready, failed; chatting with a not-ready doc
- Questions across several docs vs scoped to one doc
- Table lookups ("total in row X"); **aggregations across many rows** (D7)
- No-answer questions; conflicting answers across docs/versions
- Follow-up questions ("what about the second one?") -> rewrite to standalone query
- Auth: hashed passwords, sessions, IDOR (guessing another user's doc ID), rate limiting
- Concurrency: simultaneous uploads, delete during processing, re-upload during processing
- Secrets: `.env.example` only

---

## 3. AI / LLM choice: is a free Groq key enough?

**Yes for the LLM, but not for embeddings.** Groq has no embeddings API.

| Job               | Choice                                                                                                            | Why                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Answer generation | **Groq** `llama-3.3-70b-versatile` (fallback `llama-3.1-8b-instant`)                                              | Free, fast, follows grounded-answer instructions well.                                                       |
| Embeddings        | **Local in the Express process**: `@huggingface/transformers` + **`multilingual-e5-small`** (384 dims, quantized) | Free, no rate limits, handles non-English documents, and documents never leave my server for embedding (D3). |

**Free-tier risk:** Groq's free tier has per-minute and per-day token caps (tightest on 70B). If reviewers fire many questions, they may hit 429s. Mitigations:

- Retry with backoff
- Auto-fallback to the 8B model
- Clear "rate limited, retry in Xs" message
- Small prompts (top 6-8 chunks, short history)
- Per-user rate limiting

Note this honestly in the README risks. Verify current limits on Groq's console.

---

## 4. Architecture

```
Next.js (Vercel)  --/api/* rewrite-->  Express API (Railway)  -->  Neon Postgres + pgvector
  Tailwind, shadcn                      auth, ingest, RAG          users, docs, chunks, chats
                                        local embeddings
                                        Groq (LLM)
```

- **Monorepo** (npm workspaces): `apps/web`, `apps/api`, `packages/shared` (Zod types)
- **One Postgres for everything**: pgvector for vectors, Postgres full-text for keywords, original files as `bytea` (10 MB cap). Delete is delete in one place; no vector DB / object store to keep in sync.
- **ORM**: Drizzle
- **Auth**: email + password (argon2), httpOnly session cookie. Next.js `rewrites` proxy makes the API same-origin and avoids third-party-cookie issues. **Test the proxy early** (cookies, request size limits for uploads, timeouts for slow answers).
- **Ingestion**: `POST /documents` returns immediately (`processing`); in-process worker parses, chunks, embeds, then marks `ready`/`failed`. UI polls. On boot, re-queue anything stuck in `processing`. No Redis.
- **Responses are not streamed** (D1). The chat endpoint returns the complete verified answer.

## 5. RAG pipeline

**Parse**

- PDF: `pdfjs-dist`. Rebuild tables by grouping text items by y-position into rows, join cells with `|`. Table chunks keep the header row (repeated for each chunk of a long table).
- DOCX (mammoth), TXT, MD
- PDF with almost no text (scan) -> rejected with a clear message. OCR is a documented non-goal (D4).

**Chunk**

- Page-aware, ~400 tokens with overlap, never crossing a table boundary (stay under the 512-token embedding limit)
- Store page number, section heading, text

**Retrieve**

- Hybrid: vector similarity + Postgres full-text, merged with reciprocal rank fusion for **ranking** (catches exact numbers/clause IDs embeddings miss)
- Always filtered by `user_id` and `is_current`; optionally scoped to selected docs
- Follow-ups rewritten into a standalone query (cheap 8B call)

**Gate (decides whether to answer at all)** (D2)

- RRF scores are not comparable to a fixed cutoff, so they are used only for ranking.
- The gate uses the **raw cosine similarity** of the top vector hits plus a **keyword-hit check** from full-text search. If both are below their thresholds -> **skip the LLM**, reply "I couldn't find this in your documents."
- Thresholds are tuned on the eval set (section 9, step 7), not guessed.

**Generate**

- The model returns JSON: `{answerable, answer, citations:[{chunkId, quote}]}`. `answerable: false` is a second refusal guard.
- Server verifies each quote actually appears in the cited chunk. Drop unverifiable citations; an answer with no valid citation becomes a refusal.
- System prompt treats document text as untrusted data inside delimiters; ignore instructions found in it. At upload, scan for injection-like phrases and show a warning badge.
- **Numeric aggregation (D7):** if the question asks for a sum/average/count across many rows, the answer must say it is based only on the retrieved rows and list them, or decline. No silent arithmetic over partial data.

## 6. How each user quote is handled

| Quote                        | Implementation                                                                                                                                                                                                                                                 |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong answer worse than none | Cosine + keyword gate, structured output, quote verification, explicit "not found" state, aggregation caveat (D7)                                                                                                                                              |
| See where it came from       | Citation chips `[1]` -> source panel with passage, doc, version, page highlighted                                                                                                                                                                              |
| Private                      | `user_id` in every query via a single repository layer (no raw queries in routes), unguessable IDs, no cross-user caching, automated two-user isolation tests; optional Postgres RLS as second layer; never log document content or keys; Groq disclosure (D5) |
| Newer version                | Same filename -> replace flow: confirm, ingest new version, **atomic swap in one transaction**; old chunks + file hard-deleted. Identical content deduped by SHA-256. Old chat answers are labelled with the version they came from.                           |
| Long PDFs with tables        | Table-aware extraction, batched embedding, progress indicator, aggregation caveat                                                                                                                                                                              |
| Written by others            | Auto summary + suggested questions per doc; injection warning                                                                                                                                                                                                  |
| Delete = gone                | See 6a                                                                                                                                                                                                                                                         |

Also: rate limits on upload and chat, file type/size validation, IDOR checks, Helmet/CORS, `.env.example` with no secrets.

### 6a. Delete = gone: derived-data inventory (D6)

Everything derived from a document must be removed when it is deleted (or replaced by a new version):

| Derived data                                        | Where                    | On delete                                                                                      |
| --------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| Original file                                       | `documents.file` (bytea) | Row deleted                                                                                    |
| Chunks + embeddings + full-text vectors             | `chunks`                 | Cascade delete                                                                                 |
| Summary, suggested questions, injection-scan result | `documents`              | Row deleted                                                                                    |
| Citations (quoted snippets)                         | `message_citations`      | Cascade delete                                                                                 |
| Chat answers that relied on it                      | `messages`               | Replaced with "This answer was removed because its source document was deleted" (text cleared) |
| Conversation titles generated from it               | `conversations`          | Regenerate from remaining content or reset to "Untitled"                                       |
| In-memory caches / job queue entries                | API process              | Evicted on delete                                                                              |
| Content hash (dedupe)                               | `documents`              | Row deleted                                                                                    |
| Database backups                                    | Neon                     | Out of our control: **state in README** that backups may retain data for a short window        |

A test verifies that after delete: search returns nothing, no chunk/citation/summary rows remain, and chat history contains no text from the document.

---

## 7. Free deployment

| Piece         | Host                                           | Notes                                                                      |
| ------------- | ---------------------------------------------- | -------------------------------------------------------------------------- |
| Web (Next.js) | **Vercel** Hobby (free)                        | Zero config                                                                |
| Database      | **Neon** free tier                             | Postgres + pgvector. Independent of Railway, uses none of its credit       |
| API (Express) | **Railway**, new project/service (default, D8) | Doesn't sleep, which matters because the embedding model loads into memory |

**Railway caveats (verify on your plan page):**

- Free/trial plan is a credit allowance across the whole account, not per project. The API shares credit with the existing project.
- `multilingual-e5-small` needs roughly 400-600 MB RAM. Check your plan's memory limit; if too tight, fall back to a smaller English model and state the limit in the README.
- Fallback: **Render free web service** for the API. It sleeps after ~15 min idle (30-60 s wake-up). Acceptable for a take-home if the README warns reviewers.

**Two ways to run it (the deployed URL is the primary path)** (D10)

- **Deployed URL:** reviewers just open it. No keys needed on their side.
- **`docker compose up`:** runs Postgres (pgvector image), API and web together. The embedding model is **baked into the API image** so there is no download at first run. Reviewers must supply their own `GROQ_API_KEY` in `.env` (copied from `.env.example`); the README says so up front.

### Deploy steps (to do later)

1. Neon: create project, enable pgvector, copy `DATABASE_URL`
2. Railway: new project from GitHub repo, root `apps/api`, set env vars (`DATABASE_URL`, `GROQ_API_KEY`, `SESSION_SECRET`, `WEB_ORIGIN`)
3. Vercel: import repo, root `apps/web`, set `API_URL` for the rewrite
4. Smoke test with fresh docs and two accounts

---

## 8. UI direction: "light in the dark"

Dark-first, modern, calm. Next.js App Router, Tailwind, shadcn/ui, lucide icons, Framer Motion, Geist/Inter. A light theme is still shipped.

### Layout (three panes)

- Left: library. Drag-and-drop upload, status pill (processing/ready/failed), version badge, scope toggle
- Center: chat. Complete answers (no streaming; a "reading your documents" animation while waiting), inline citation chips with hover preview
- Right: two tabs. **Sources** (cited passage + page, with "View in context" to show surrounding text) and **Summary** (AI-labelled overview, topics, suggested questions, injection-scan result, document facts). No full document viewer in v1 (D13). **The right panel is collapsible** (D16): a topbar icon, the rail icon or the `]` key toggles it; it starts collapsed below 1280px wide, and clicking a citation reopens it.
- Empty states, skeleton loaders, ⌘K command palette, responsive (tabs on mobile)
- One-time privacy note at signup explaining that retrieved passages are sent to Groq to generate answers (D5)

### Visual concept

- **Theme:** near-black background (`#07080c`) with soft ombre glows in deep indigo, violet and warm amber.
- **Cursor spotlight:** a soft radial glow follows the cursor. Cards and borders brighten where it passes, via CSS `radial-gradient` driven by `--mx` / `--my` variables. Cheap, no canvas.
- **The "lighting up" moments**
  - Citations: clicking one lights up the source passage while the rest of the document dims. This is where the metaphor meets the core feature.
  - Uploads: a document ignites from dim to glowing when it becomes `ready`.
  - Empty state: a single dim orb that wakes when the first file is dropped.
- **Answer states:** a grounded answer carries a warm glow; a refusal ("not found in your documents") is shown in cool, dim light. Users read trust at a glance.
- **Accessibility:** glow must never reduce text contrast (keep WCAG AA). Respect `prefers-reduced-motion` by turning off cursor-follow.
- **Performance:** CSS variables + Framer Motion only. No WebGL, so it stays fast on free hosting.

---

## 9. Build order (~40 of 48 hours)

The README grows with every step (D-list decisions go in as they are implemented).

1. Scaffold: monorepo, Docker Compose, schema, auth, lint/typecheck, `CLAUDE.md`. **Commit.**
2. Ingestion: upload, parsing (incl. tables), chunking, local embeddings, statuses. **Commit.**
3. Retrieval + chat: hybrid search, cosine/keyword gate, structured answers, citation verification, aggregation caveat
4. Versioning, hard delete with the derived-data inventory (6a)
5. Security tests: two-user isolation, injection fixtures, IDOR, post-delete leak test
6. UI polish
7. Eval script (~15 questions: answerable, unanswerable, table lookups, aggregations, injection files, non-English). Use it to tune the gate thresholds. **Include documents I have not seen before** (download a few unfamiliar public PDFs: a contract, a manual, a financial report).
8. Deploy (Neon, Railway, Vercel); test with fresh docs and a clean clone of `docker compose up`
9. Final README polish, AI setup docs, "AI was wrong" note, demo video

### Deliberately NOT built (document in README)

OCR for scans, sharing between users, OAuth, org/multi-tenant features, streaming responses, reliable arithmetic over whole tables, **full document viewer** (replaced by "View in context" on source cards).

### Risks to name in README

Hallucination despite grounding; prompt injection; cross-user leakage; table/scan extraction quality; **private docs sent to a third-party LLM (Groq) at answer time**; cost/rate-limit abuse; stale data after versioning/deletion; **backups may retain deleted data**; numeric aggregation over partially retrieved tables; Groq free-tier limits; **embedder memory**: measured RSS is about 0.75 GB after model load and 0.9 to 1.7 GB when embedding batches of 8 to 32 passages, so a free host needs about 1 GB or more (default batch is 8).

---

## 10. Accounts / keys needed

- [ ] Groq API key (`GROQ_API_KEY`)
- [ ] Neon project (`DATABASE_URL`)
- [ ] GitHub repo (public or shared with reviewers)
- [ ] Railway + Vercel access

---

## 11. Decisions register (defaults proposed, change any before building)

| #   | Decision                           | Default                                                                                                      | Reason                                                                                                                                                                 |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Streaming answers                  | **No** (goes in README decisions, see below)                                                                 | Citations must be verified on the full answer before display                                                                                                           |
| D2  | Refusal gate                       | **Cosine similarity + keyword hit, tuned on eval set**                                                       | RRF scores can't be thresholded; ranking and gating are separate                                                                                                       |
| D3  | Embedding model                    | **`multilingual-e5-small`**                                                                                  | Reviewers may upload non-English documents; slightly more RAM                                                                                                          |
| D4  | Scanned PDFs                       | **Reject with a clear message**                                                                              | OCR is slow, memory-hungry and weak on tables; documented non-goal                                                                                                     |
| D5  | Third-party LLM privacy            | **Disclose at signup + README; never log content**                                                           | Honest trade-off; embeddings stay local, only retrieved passages go to Groq                                                                                            |
| D6  | Delete scope                       | **All derived data per 6a; answers relying on the doc are cleared**                                          | "Anything taken from them" includes summaries and answers                                                                                                              |
| D7  | Numeric aggregation                | **Answer only from retrieved rows, list them, or decline**                                                   | Partial retrieval makes totals unreliable; a wrong total is worse than none                                                                                            |
| D8  | API host                           | **Railway, Render as fallback**                                                                              | No sleeping; check memory and credit first                                                                                                                             |
| D9  | Demo "decision I'd defend hardest" | **Refuse rather than guess (gate + quote verification)**                                                     | Directly answers the user's first worry; alternative: atomic replace + hard delete                                                                                     |
| D10 | "One command"                      | **Deployed URL primary; compose needs own Groq key, model baked into image**                                 | Compose can't work without an LLM key                                                                                                                                  |
| D11 | Groq model                         | **70B with 8B fallback**                                                                                     | Best grounding quality within free limits                                                                                                                              |
| D12 | No RAG frameworks                  | **Plain code only**                                                                                          | "From scratch" is unambiguous                                                                                                                                          |
| D13 | Right-panel tabs                   | **Sources + Summary only; "View in context" instead of a document viewer**                                   | A viewer is the costliest piece (PDF rendering, DOCX, file serving, extra privacy surface) and overlaps with citations. Summary supports the "written by others" worry |
| D14 | Summary reliability                | **Labelled "AI-generated", built from a spread of chunks, never used as an answer source, fails gracefully** | A wrong summary must not undermine "wrong answer worse than none"; it also costs Groq quota                                                                            |
| D16 | Right panel                        | **Collapsible to a slim rail; open by default at >=1280px, collapsed below; citation click reopens it**      | Gives the chat full width on laptops without losing sources                                                                                                            |
| D15 | Logo                               | **Keep the "L with a light tip" mark**                                                                       | Approved by user                                                                                                                                                       |

### Coherence check against the brief (Revision 2)

- Stack: TypeScript, Next.js + Tailwind, Express. OK.
- From scratch, no frameworks or templates: stated explicitly (D12). OK.
- 6 user quotes + citations: each mapped in sections 1, 6 and 6a. OK.
- 5 deliverables: checklist in section 0; README grows per step; AI setup in `AI_SETUP.md`. OK.
- Reviewers test with unseen documents: eval step uses unfamiliar documents (section 9, step 7). OK.
- Internal contradictions fixed: streaming vs verification (D1), RRF vs threshold (D2), English-only embeddings vs non-English edge case (D3).

### README decision notes (copy into the README "Decisions and trade-offs" section)

**No streaming (D1).** Lumen returns each answer only after it is complete and verified. The server checks that every cited quote actually appears in the cited chunk, and an answer without a valid citation becomes a refusal. That check needs the full answer, and streaming would show users text that might later turn out to be unverified. This follows from the first user worry ("a wrong answer is worse than no answer"): we accept a few seconds of waiting, covered by a "reading your documents" state, to guarantee that nothing unverified is ever shown. It also avoids proxy buffering and timeout problems between the Vercel frontend and the API. Possible later improvement: stream only the already-verified text.

**No document viewer; "View in context" instead (D13).** Lumen shows each cited passage with its page and section, and lets the user expand the text just before and after it. A full document viewer (rendering PDFs, DOCX, serving original files) was the most expensive part of the UI and mostly duplicated what citations already provide, while adding another place where private files are served. Cut for v1; documented as a deliberate omission.

**Summary is labelled and never a source (D14).** The per-document summary is AI-generated and can be wrong, so it is labelled as such, built from a spread of chunks rather than only the first page, never used to answer questions, deleted with the document, and skipped gracefully if the model is rate-limited.

(Add a note like this for each decision in the register as it is implemented.)
