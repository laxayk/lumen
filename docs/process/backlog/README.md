# Lumen backlog

Jira-style tickets for the build. One file per ticket in `tasks/`; `BOARD.md` is generated from them and shows progress at a glance.

## How to track and check things off
1. **See where we are:** open `BOARD.md` (progress bars, next-up list, every ticket with a checkbox).
2. **Work a ticket:** open `tasks/LUM-0xx.md`. Tick the boxes in *Outcome* and *Tests needed* as they become true.
3. **Change status** with the helper (from this folder), then it regenerates the board:
   ```
   node board.mjs start LUM-003          # In progress
   node board.mjs review LUM-003         # In review
   node board.mjs done LUM-003 a1b2c3d   # Done, ticks all boxes, records the commit hash
   node board.mjs block LUM-003 "why"    # Blocked, with a note in the ticket log
   node board.mjs next                   # what can be started now (dependencies done)
   node board.mjs                        # just regenerate BOARD.md
   ```
   You can also edit `**Status:**` in a ticket file by hand and run `node board.mjs`.

## Ticket anatomy
Epic · Type · Priority · Estimate · Depends on · Brief link (which user worry or decision it serves) · Description · **Specification by example** (Given/When/Then scenarios) · **Outcome** (definition of done) · **Tests needed** · Standard checks · Notes and log (suggested commit message, hash).

## Epics
| Epic | Tickets |
|---|---|
| E1 Foundation and tooling | LUM-001 to 004 |
| E2 Auth and accounts | LUM-005, 006 |
| E3 Ingestion (parse, chunk, embed) | LUM-007 to 015 |
| E4 Retrieval and answering (RAG core) | LUM-016 to 022 |
| E5 Versions and deletion | LUM-023 to 025 |
| E6 Frontend (UI) | LUM-026 to 030 |
| E7 Security and quality | LUM-031 to 034 |
| E8 Deploy and delivery | LUM-035 to 040 |

## Priorities
- **P0** must ship: removing it breaks a user worry or a required deliverable.
- **P1** should ship: improves quality, safe to cut under time pressure.
- **P2** nice to have: only if time is left (a few are noted inside tickets).

Estimates are focused hours **with AI assistance**, not calendar time.

## Working rules
- **One ticket, one or a few small commits**, authored by the user only (no co-author lines). The suggested message is in each ticket.
- Re-read `plan/BRIEF.md` before starting an epic. Log AI mistakes in `plan/AI_MISTAKES.md` the moment they happen, and prompts in `plan/PROMPTS.md`.
- A ticket is Done only when its Outcome and Tests boxes are ticked and the standard checks pass.
- Write each decision's README paragraph when you implement it (see "README decision notes" in `PLAN.md`).

## Suggested order (critical path)
1. **Foundation:** 001 then 002, 003, 004 in parallel.
2. **Core backend:** 005, 007, 008, 009, 010, 012, 013, 014, then 016, 017, 018, 019, 020, 021.
3. **Core frontend (can overlap with step 2 once 005 and 021 exist):** 006, 026, 027, 028, 029.
4. **User-worry features:** 023 (versions), 024 (delete), 015 (summary and injection scan).
5. **Proof:** 031, 033 (eval and threshold tuning), then deploy 035.
6. **Deliverables:** 037, 038, 039, 040. Keep 038 running from the start.

## Time reality (as of 2026-12-11 09:30 UTC)
- Deadline is 2026-12-12 06:26 UTC, roughly **21 hours** away, including sleep and review time.
- P0 estimate is about **37 AI-assisted hours**; all tickets about 44. That does not fit in 21 wall-clock hours, even before review and debugging.
- Options, in order of preference:
  1. **Ask the hiring contact for more time.** The email explicitly invites it; a short, specific request (for example a further 24 hours) is normal and looks responsible.
  2. **Parallelise.** Backend and frontend tickets are independent after LUM-005 and LUM-021 contracts exist; split them across sub-agents or sessions.
  3. **Cut P1/P2 first** (LUM-011 DOCX, 015 summary, 022 context, 025 cost guards, 030 polish, 032, 034, 036), then thin out P0 tests but never the security and delete tests.
- Do not cut the six user worries: isolation (007, 031), citations (020), versions (023), delete (024), tables (010), injection handling (019).
