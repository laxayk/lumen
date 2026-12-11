# AI setup: how Lumen was built with AI, and one place the AI was wrong

The brief asks for the CLAUDE.md / main prompts used, plus one place the AI was wrong and how it was caught. This page is that deliverable. Raw logs are in [`docs/ai-log/`](ai-log/).

## Tools and how they were used

- **Claude Code** (Claude models) did the building. One main session acted as **lead** (planning, merging, logs); up to 3 **developer sub-agents** and up to 2 **QA/reviewer sub-agents** worked in parallel, each in its own git worktree and feature branch, with **disjoint ownership** of directories so work never overlapped. Only the lead merged into `develop`. I (the human) made every product decision, approved the plan and designs, and kept all commits under my own identity (no co-author trailers).
- **Planning before code:** the brief was saved verbatim, turned into requirements per user quote, then a plan with a numbered decisions register (D1-D16), approved designs (10+ screens, logo, system design) and a 40-ticket backlog with Given/When/Then scenarios, outcomes and tests per ticket. Agents built from those tickets.
- **QA by independent agents:** reviewers had to reproduce behaviour (run the app, generate their own adversarial PDFs, mutate the `user_id` filters) rather than trust the developers' green tests.

## The CLAUDE.md we actually used

[`/CLAUDE.md`](../CLAUDE.md) in the repo root is the real instruction file every agent read first. It holds the six user worries as hard rules (user-scoped queries, 404 not 403, untrusted document text, no content in logs, no streaming, hard delete), the git workflow and the multi-agent rules (worktrees, ownership, who merges). Its git history shows how it evolved: the sub-agent section and the "check the real database / real data" lessons were added after things went wrong.

## Main prompts (distilled; full list in [`ai-log/prompts.md`](ai-log/prompts.md))

1. **Read the brief from the email and say what to build, deliver and test** (found the PDF attachment, mapped each user quote to a requirement and edge cases).
2. **Plan the architecture and stack under free-tier constraints** (Groq has no embeddings, so local embeddings; Postgres + pgvector; Vercel + Railway + Neon).
3. **Keep a source of truth:** "keep the complete understanding of the task and deliverables in the plan folder", and "keep the AI prompts and mistakes along the way".
4. **Coherence check against the brief** ("is the plan in coherence with the brief?") which found 3 internal contradictions (streaming vs citation verification, RRF scores vs a threshold, English-only embeddings vs non-English edge case) and 7 gaps (e.g. derived data on delete, the third-party LLM privacy trade-off).
5. **Design first:** a "light in the dark" visual concept, then screens, logo and system design as local HTML with notes, reviewed before any code.
6. **Break the plan into Jira-style tickets** with specification-by-example, outcomes and tests, plus a board script that tracks progress.
7. **Orchestrate sub-agents:** "up to 3 developers, up to 2 QA, no overlap, commits under my git user, work on develop and feature branches" (the constraints in that prompt are what made parallel work safe).
8. **QA-heavy loops:** "increase QA, reduce dev; leave trivial bugs for later; focus on functionality and big issues."

## The one place the AI was wrong: the relevance gate refused nothing

**What the AI did.** The product's first promise is "a wrong answer is worse than no answer", so questions unrelated to the documents must be refused _before_ the language model is called. We built a relevance gate (refuse when the best cosine similarity is low _and_ there is no keyword match) and a retrieval module that supplies the keyword signal. Both were built by AI agents, both had passing unit tests.

**Why it looked right.** The gate was tested with hand-made scores; retrieval was tested for ranking quality. Nobody tested the contract between them: "keywordHit means a real keyword match".

**What was wrong.** In production `keywordHit` was _always true_: the full-text query ORed every word including stop words ("the", "of"), so even "What is the capital of Australia?" matched a chunk containing "the". The gate therefore refused nothing: 0 of 7 unrelated questions were blocked at any threshold.

**How I caught it.** The evaluation runner (ticket LUM-033, commit `41f4f43`) drove the _real_ pipeline with the _real_ embedder over five unfamiliar public documents (a contract, NIST CSF, an IRS publication, the German constitution, a Federal Reserve report) and printed a gate-block rate of 0%. An independent QA agent reproduced it on its own corpus (12 of 12 unrelated questions passed the gate).

**The fix.** Commit `c338f6c` (`fix(rag): meaningful keyword signal for the relevance gate; default minCosine 0.84, GATE_MIN_COSINE`): a keyword hit now requires at least two distinct non-stop-word query terms in the chunk, in several languages, and the cosine floor was moved to 0.84 from the measured distributions (relevant best-cosine 0.84-0.89, unrelated 0.78-0.85). Regression test: `apps/api/src/__tests__/gate-signal.test.ts` (an off-topic question gets no keyword hit and is refused without any LLM call; on-topic and exact-term questions pass). Re-measured result in `apps/api/eval/REPORT.md`: all 11 answerable questions pass the gate, 4 of 7 unanswerable are blocked before the model (the remaining near-misses rely on the model declining plus quote verification).

**What it changed in how we work.** `CLAUDE.md` now says contracts between modules need an end-to-end test with real data; every other QA round used real inputs (half-scanned PDFs, 400 KB of Chinese text, nested log objects) and found more bugs behind green tests.

### Other things the AI got wrong that QA caught (all fixed, all in `ai-log/ai-mistakes.md`)

- A PDF with one scanned page and many text pages passed the "is this a scan" check (document-wide average), silently dropping the scanned page; fixed with per-page coverage (`emptyPages`) and a 20% rejection rule.
- The chunker was quadratic on text without sentence breaks (CJK 400 KB took 72 s and blocked the event loop); now linear (1.0 s).
- Citation verification accepted quotes like "FAQ" and never compared the answer's numbers or prose to the sources; now enforces minimum quote size, figure matching and an answer-support check.
- Library APIs recalled from memory were wrong several times (nonexistent pdf.js option, wrong destroy method); caught by `tsc` and by inspecting real extracted rows.
- Test setups that shared one database made agents' runs fail randomly; fixed by one database per agent and a global test setup that refuses to run without an explicit test database.

## What I would still do with more time

Run a larger real-model evaluation (the first real run is in `apps/api/eval/REPORT.md`: 20 cases over 5 public documents, 7 of 7 unanswerable refused, 9-10 of 12 answerable answered across two runs, 100% of citations verified; development used an extractive fake model for most testing, and the real key arrived late), tune the gate and answer-support thresholds on more real outputs, and build/verify the Docker images (no Docker on the development machine). The free Groq tier (about 8000 tokens per minute per model) also limits how many questions the hosted demo can answer per minute.
