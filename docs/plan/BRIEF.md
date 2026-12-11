# The Brief: source of truth

> Come back to this file whenever a decision feels unclear. Everything we build is judged against it.
> Source: email "Full Stack Developer - Virallens" from the Virallens talent team, Dec 10, 2026, attachment `ViralLens_Take-Home__Chat_With_Your_Documents.pdf`.

## Deadline

**48 hours from receiving the brief.** Received ~2026-12-10 06:26 UTC, so due ~**2026-12-12 06:26 UTC (~11:56 IST)**.
Submit by **replying to the same email thread**. If more time or questions are needed, ask the Virallens talent team (allowed by the email).
I already replied committing to the 48-hour window.

## The task (verbatim from the brief)

"Build an app where anyone can sign up, upload their own documents and chat with them. Build it from scratch, using retrieval-augmented generation (RAG)."

| Item     | Details                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------- |
| Deadline | 48 hours from receiving this brief                                                                         |
| Stack    | TypeScript throughout: a Next.js and Tailwind frontend, an Express backend. Everything else is your choice |
| AI tools | Expected. Use Claude Code, Cursor or anything else                                                         |

## The problem: what early users told them (verbatim)

1. "I make real decisions based on these answers. A wrong answer is worse than no answer."
2. "My documents are private. Nobody else should ever see them, or anything taken from them."
3. "I often upload a newer version of a document. I can't have answers coming from the old one."
4. "My files are long PDFs full of tables, not neat text."
5. "Half my documents were written by other people. I don't always know what's in them."
6. "When I delete something, I expect it to be gone."

Also implied by the brief: "I need to see where each answer came from" (citations).

## What they want from me (verbatim)

- "Build the first version you would actually ship. You decide what it includes, how it works and what to leave out, and you tell us why."
- "We will test it ourselves: we'll sign up, upload our own documents and ask our own questions. Test it with any documents you like, and build it for documents you haven't seen."
- "Use any AI tools you like, but build the product yourself: no ready-made 'chat with your docs' product or template. Keep secrets out of the repo."

## What to submit (5 deliverables)

1. **Repo, with its commit history.** (They read the history. Commits must be small and meaningful.)
2. **A way for them to run it:** a deployed URL, or one command that starts everything.
3. **README:** how to run it, how it works, the decisions and trade-offs made, what I chose NOT to build and why, and the biggest risks I see in this product.
4. **Your AI setup:** the CLAUDE.md, Cursor rules or main prompts used, **plus one place the AI was wrong and how I caught it.**
5. **A demo video:** a short demo, then **the one decision I'd defend hardest.**

## Hard rules (disqualifying if broken)

- Built from scratch. No ready-made "chat with your docs" product or template.
- No secrets in the repo (including git history).
- TypeScript throughout; Next.js + Tailwind frontend; Express backend.

## What the reviewers will actually test

- Sign up as a new user, upload **their own, unseen** documents, ask **their own** questions.
- So: robustness on arbitrary documents (long PDFs, tables, odd formatting, injection text) matters more than a polished demo set.
- Likely probes: unanswerable questions, table lookups, a second account trying to see the first's data, uploading a newer version, deleting a document and asking about it again, a document with hostile instructions inside.

## What they are really judging

Judgment, honesty about trade-offs, and care for the user's stated worries. "Which decisions and why" matters as much as features. Fewer features done properly beat many done loosely.

## Final-hours checklist (copy into the last day)

- [ ] Deployed URL works from an incognito window, fresh signup, fresh docs
- [ ] `docker compose up` works from a clean clone
- [ ] No secrets in repo or history (`git log -p | grep` for keys); `.env.example` present
- [ ] README has all five parts: run, how it works, decisions, not-built-and-why, risks
- [ ] AI setup file(s) included, with the "AI was wrong" story
- [ ] Demo video recorded and linked, ends with the one decision defended
- [ ] Commits authored by me only (no co-author trailers)
- [ ] Reply sent to the Virallens talent team's email thread with repo, URL, video link, before the deadline
