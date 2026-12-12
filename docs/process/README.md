# How Lumen was built (process)

Everything here is a snapshot of the working notes kept next to the code while building, so the process is visible, not only the result.

| What | Where |
|---|---|
| The brief, verbatim (requirements and the six user worries) | [`../plan/BRIEF.md`](../plan/BRIEF.md) |
| Plan and the decision register D1-D16 | [`../plan/PLAN.md`](../plan/PLAN.md) |
| Backlog: 40 tickets with Given/When/Then scenarios, outcomes and tests | [`backlog/tasks/`](backlog/tasks/), board in [`backlog/BOARD.md`](backlog/BOARD.md) |
| How the backlog and board tooling work | [`backlog/README.md`](backlog/README.md), [`backlog/board.mjs`](backlog/board.mjs) |
| QA: findings per wave, and the deferred minor items | [`QA_FINDINGS.md`](QA_FINDINGS.md), [`backlog/QA_BACKLOG.md`](backlog/QA_BACKLOG.md), raw agent reports in [`backlog/qa-inbox/`](backlog/qa-inbox/) |
| Evaluation of retrieval, the relevance gate and the real model | [`../../apps/api/eval/REPORT.md`](../../apps/api/eval/REPORT.md) |
| AI setup, prompts, and where the AI was wrong | [`../AI_SETUP.md`](../AI_SETUP.md), [`../ai-log/`](../ai-log/) |
| Design: screens, logo, system design (also served at `/design`) | [`../../apps/web/public/design/`](../../apps/web/public/design/) |
| Deployment guide and log | [`../deploy.md`](../deploy.md) |
| Prompt-injection run with the real model | [`injection-manual-run.md`](injection-manual-run.md) |
| Final checklist and demo script | [`final-checklist.md`](final-checklist.md), [`demo-script.md`](demo-script.md) |

## The workflow in one paragraph
Brief first, then a plan with numbered decisions, then approved designs, then a backlog written as small tickets. One lead session (planning, merging, logs) coordinated up to three developer agents and two QA agents, each in its own git worktree with its own directories, merging only through the lead into `develop`. QA agents reproduced behaviour (generated their own hostile PDFs, mutated the `user_id` filters, drove the real UI) instead of trusting green tests, and their findings feed the tickets. Anything a test could not see (the Docker stack, the first real model call, the live deployment) was checked by hand and logged in the AI-mistakes file.

## Honest notes
- The board is a snapshot; tickets still marked In review have open items written in their notes (for example the production two-account isolation check was not run).
- Task files mention `plan/...` paths: those are the original working folders, mirrored here.
- Names of people were removed from these copies.
