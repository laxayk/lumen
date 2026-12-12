# Main prompts log (scratch, not in the repo)

Claude keeps this updated as we go. Only the prompts that shaped the project are kept (not every message). Final versions get copied to `lumen/docs/ai-log/` and summarised in `lumen/docs/AI_SETUP.md`.

Format: the prompt (verbatim or lightly trimmed), what it produced, and what I changed or decided.

---

## 01: Read the brief from email (2026-12-10)
**Prompt:** "Go through my gmail and see virallens mail for the take home assignment and check what needs to be built, delivered, and edge cases. brief me about it"
**Produced:** Found the thread, downloaded the PDF attachment, summarised the task, the 5 deliverables, a table mapping each user quote to a requirement, and an edge-case list.
**Outcome:** Became the basis of `BRIEF.md`. Note: the brief lived only in the PDF, not the email body, so a search of the email text alone would have missed it.

## 02: Architecture and stack planning (2026-12-10)
**Prompt:** "plan the architecture and stack, if free groq key will be alright for use of RAG and AI in the app. Also how can we freely deploy it, I want it to be free, I am already using railway for some other project in free month plan, let me know where and how. Also genuinely want to take care of all the points and make this a useful application. I also want the UI to be modern useful thoughtful and chic"
**Produced:** Full plan: Groq for the LLM, local embeddings (Groq has no embeddings API), Postgres + pgvector, Next.js/Express split, per-quote design, Vercel + Neon + Railway deployment, build order.
**Outcome:** Saved as `PLAN.md`. Open decisions remain: LLM model, API host, scanned PDFs, streaming.

## 03: Naming and visual concept (2026-12-10)
**Prompt:** "suggest something related to Lumos? from harry potter, I am also envisioning a dark theme with a little ombre spot lights like lumos, interactive"
**Produced:** Name options (flagged the trademark risk of the literal word), plus a "light in the dark" design concept: ombre glows, cursor spotlight, citation "light up" moments.
**Outcome:** Chose **Lumen**. Design concept added as section 8 of `PLAN.md`.

## 04: Process rules (2026-12-10)
**Prompt:** "let me see the plan first! and take decisions needed first once everything is final we can break it into sub tasks then continue building and committing with those. Also on git level I don't want built with Lakshay and claude, I want commits to go by my name only"
**Produced:** Saved commit-attribution rule to memory; paused before building.
**Outcome:** Workflow: decisions first, then subtasks, then build and commit per subtask. Commits by the user only.

## 05: Keep the source of truth and AI setup along the way (2026-12-10)
**Prompt:** "keep the complete understanding of the task and deliverables also in plan folder ... how will the part of deliverables where I need to tell AI prompts, usage, claude.md or something, how will we build it along the way"
**Produced:** `BRIEF.md`, `AI_SETUP.md`, `AI_MISTAKES.md`.
**Outcome:** This file added on request. See the first entry in `AI_MISTAKES.md` for the process lapse this exposed.

---
(Add new entries below as the build progresses.)

## 06: Coherence check and plan revision (2026-12-10)
**Prompt:** "is the plan in coherence with the Brief?" then "yes fold all ten in with your proposed defaults, do the changes needed in plan to match the brief and requirements."
**Produced:** A gap analysis (3 internal contradictions, 7 gaps vs the brief), then PLAN.md Revision 2 with a decisions register (D1-D12) and a derived-data inventory for deletes.
**Outcome:** Defaults proposed for all open decisions; still pending the user's approval. Key changes: no streaming, cosine+keyword gate, multilingual embeddings, full derived-data delete, Groq privacy disclosure, aggregation caveat, no RAG frameworks.

## 07: Why no streaming (2026-12-10)
**Prompt:** "Why did we remove streaming and going with full processing" then "...a note on why we are doing this and not streaming shall go with deliverable in README decisions"
**Outcome:** Reason recorded: citation verification needs the full answer. Added a ready-to-paste "No streaming (D1)" note to PLAN.md under "README decision notes".

## 08: Design files, logo and system design (2026-12-10)
**Prompt:** "I am good with the plan now. Now make the Design files and pages that will be there with notes and images. Make a cool logo too. Also for the code part design the system. Do it locally if possible such that visually its good and easy to understand. This way we will have definitive screens, designs, and early feedback on how it will look and cover."
**Produced:** `plan/design/`: 10 interactive HTML screens (dark + light + mobile) with numbered design notes and screenshots, logo (mark, wordmark, favicon), design tokens, and a system-design page (overview, ingestion sequence, question pipeline, data model, replace/delete lifecycle, security layers, API, repo layout). Hub at `plan/design/index.html`.
**Outcome:** Awaiting user feedback on look and structure. Open questions listed at the bottom of `design/NOTES.md`.

## 09: Summary and Document tabs decision (2026-12-11)
**Prompt:** "I am fine with the designs and architecture, looks good, keep the logo as you made. For Summary and document tab what exactly does it intend to do and what are the drawbacks" then "yes, update the plan and design with that"
**Produced:** Explanation of both tabs with drawbacks; recommendation to ship Summary and cut the Document viewer in favour of "View in context". Plan updated (D13-D15, not-built list, README notes). Design updated: two tabs, "View in context" on source cards, new screen 11 (Summary tab).
**Outcome:** Logo approved as is. Right panel = Sources + Summary only.

## 10: Collapsible right panel (2026-12-11)
**Prompt:** "The right hand summary panel should be collapsible."
**Produced:** Design: panel collapses to a slim rail (topbar toggle, rail icon, `]` key; starts collapsed below 1280px; citation click reopens). New screen 12. Plan: D16 added, UI section updated.
**Outcome:** Closes the last open design question.

## 11: Backlog (2026-12-11)
**Prompt:** "Now let's make the subtasks in a backlog folder in plan. Do make all of them like tasks we make on jira with description, sbe's, outcome, epic, tests needed and a way to keep tracking and checking them off"
**Produced:** `plan/backlog/`: 40 ticket files (8 epics) with description, specification by example, outcome checklist, tests needed, dependencies, priority and estimate; `board.mjs` generates `BOARD.md` with progress bars and a next-up list; README explains usage.
**Outcome:** Estimates show about 37 P0 hours against about 21 hours to the deadline, so the backlog README recommends asking the hiring contact for more time and lists what to cut first.

## 12: Orchestrating the build with sub-agents (2026-12-11)
**Prompt:** "Let's start building it. Spawn up to 3 developer subagents as per need - assign them the tasks. Don't let there be overlaps or duplication of work. It's ok if some agent has to wait on another sometimes. Spawn up to 2 QA and Checking plus reviewer as per code and as per the task and always keep bigger picture in mind. The commits should always go by my git user. After setting up the main branch, continue everything in develop branch or develop/feature or /bug branch. Will add github CI/CD later after few things are built"
**Why it worked (keep this shape for future prompts):** it gave limits (max 3 devs, max 2 QA), a hard constraint on overlap, an explicit identity rule for commits, a branching model, and a deferred item (CI/CD), so nothing had to be guessed.
**Produced:** Lead set up `main`/`develop` and LUM-001 first (needs git identity and DB answers from the user). Then 3 developers with disjoint ownership (A: API platform and DB; B: embed/ingest/llm modules; C: web) each in its own git worktree and feature branches, working from the ticket files; the lead merges into `develop`; QA and review agents are spawned once there is code. Agents do not touch `plan/` and report AI mistakes back for the log.
**Outcome:** Wave 1 running: A on LUM-003, 002, 007; B on LUM-013, 009, 010, 012, 016 (011 if time); C on LUM-004, 006, 026.

## 13: QA review loop (2026-12-11)
**Prompt:** (part of prompt 12) "Spawn up to 2 QA and Checking plus reviewer as per code and as per the task and always keep bigger picture in mind."
**Produced:** QA reviewer 1 reviewed LUM-003, 009, 010, 013 against each ticket's scenarios, ran the code, and tried to break the PDF/table work with its own fixtures. Verdict: all four ACCEPT WITH NOTES; 11 findings (3 major: partial scans silently dropped, year-only table headers not recognised, embedding ticket's RAM/Dockerfile outcomes missing; minor: log redaction, error logging, placeholder secret, rotated text, long-cell tables, header heuristics, boilerplate). Findings routed to the owning developers as bugfix branches; QA's `it.fails` tests merged so fixes are provable.
**Outcome:** The review caught "silent wrong output" cases that unit tests had not, which maps directly to user worry 1 (a wrong answer is worse than none).

## 14: Wave 2 triage and reassignment (2026-12-11)
**Context:** Developers A, B, C all reported; QA 1 reported. Lead merged everything into `develop` (resolving package.json unions and taking develop's lockfile), then rebalanced work: ingestion worker (LUM-014) and retrieval (LUM-017) moved to Developer A because they compose A's repos/queue with B's modules; B keeps pure RAG modules (018-020) then the QA ingest fixes; C builds chat/sources UI on a contract it defines in new shared files; QA 2 spawned for security and isolation on the DB/auth/upload code.
**Lesson:** assign integration tickets to the agent who owns the contract they integrate against, not to the author of the pure modules.

## 15: Wrap-up and shut down (2026-12-11)
**Prompt:** "finish these workers work and pause work then close open resources on my machine after that" (preceded by "reduce number of workers for now as limit is being used very fast").
**Done:** Asked workers to finish only the item in progress, commit, stop their processes and report. Merged completed work (LUM-021 conversation pipeline + QA wave 2 fixes), left LUM-027 library UI as an unmerged WIP branch, synced GitHub, then stopped Postgres 18 and verified nothing else was listening.

## 16: Full-capacity resume and wrap-up (2026-12-11)
**Prompts:** "resume work, start postgres and continue the workers in maximum capacity" then "complete all tasks running push commits and then stop workers and background processes".
**Done:** 5 agents ran in parallel (3 devs, 2 QA). Merged: chat pipeline hardening, gate keyword fix, per-user quotas, summary endpoints and worker wiring, real-API library/chat/summary UI, linear-time chunker, stronger verification and answer-support check, eval report, README, Docker files (unverified), deploy prep. Everything pushed; workers idle; Postgres stopped.

## 17: Session restart: more QA, less dev, defer trivial bugs (2026-12-11)
**Prompt:** "continue all, check if more is pending on QA, increase QA and reduce dev, Leave trivial bugs for later in adding as qa in backlog, focus on completion of functionalities, features and high/big QA issues"
**Done:** Old agents were gone after the session restart, so a fresh team was spawned: 1 developer (Dev D: LLM_MODE=fake demo model so the whole app is testable without a Groq key, Vercel/web deploy config, a real end-to-end run) and 2 QA (QA 3: functional end-to-end through the real UI; QA 4: release readiness: clean-clone run of the README, claims audit, ticket completeness, decisions D1-D16, missing functionality, static Docker/deploy review). Minor/nit findings go to `plan/backlog/qa-inbox/*.md` and `QA_BACKLOG.md`; only major/blocker findings are routed to the developer. Lead wrote `docs/AI_SETUP.md` (the deliverable) from the logs.

## 18: Real Groq check (2026-12-11)
**Prompt:** "key added, run the real Groq check that blocker is off now"
**Done:** Listed the models available to the key first: the defaults named in code and docs (llama-3.3-70b-versatile, llama-3.1-8b-instant) did not exist (404). Switched to openai/gpt-oss-120b / 20b with low reasoning effort; found the free-tier token limit (~8000/min per model), cut the answer prompt to 6 passages, made the eval wait out 429s. First real run: 7/7 unanswerable refused, 10/12 answerable answered, 100% citations verified. Results appended to apps/api/eval/REPORT.md.

## 19: Wave 4 integration (2026-12-12)
Merged Developer D's branch (fake demo model, storage byte cap, summary-retry fix, model warm-up, 401 handling, README accuracy, Vercel notes). QA 3 resumed for chat flows on the fake model; QA 4 resumed for re-verification, a fresh clean-clone run and review of the new code (fake-mode production safety, open-redirect on `next`, root .env read by next.config).

## 20: Live demo review and fixes (2026-12-12)
**Prompt:** "1. What is the use of these 3 dots it doesnt do anything. 2. Once collapsed, it has 2 buttons to open it. 3. To view summary by clicking on this source, it only works if I click on the name" (with screenshots)
**Done:** Removed the dead button, one opener per panel state, whole library card selects the document. Tested live as the demo user.
**Prompt:** "try now, and ask questions too after seeing summary" / "check the page now added the plan.md doc still so many issues in suggested questions only"
**Done:** Asked the suggested questions on the live site; two documents showed refusals. Reproduced locally with the real model and found two verifier causes (ellipsis-joined quotes, markdown markers), fixed with tests. The gate cutoff (0.84) was left alone and logged as QB-058.
**Prompt:** "on each API, WEB, postgres, apply the limits needed for cpu and ram in settings"
**Done:** api 2 vCPU / 2 GB, web 1 vCPU / 1 GB, postgres 1 vCPU / 1 GB, set in Railway service settings.
**Prompt:** "update the board and all tasks" / "get main and develop in sync"
**Done:** Ticks only for what was verified; production isolation check left open (blocked by the permission system, not run).
**Prompt:** "check what is left, is the repo clean, what from the plan folder should we add so the process is visible; give a route to the system design and design pages on the live site, mention it in the README, no button in the app"
**Done:** Design pages served from `/design` (static, redirect from `/design`), system-design page regenerated for Railway and gpt-oss, process docs (backlog, QA findings, logs) added under `docs/`.

