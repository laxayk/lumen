# Lumen

Chat with your documents, with sources you can check. Built for the Virallens take-home.

> README is written progressively. Final sections (run, how it works, decisions, not-built, risks) are completed in ticket LUM-037.

## Quick start (development)

```bash
npm install
cp .env.example .env   # then fill in values
npm run check
```

## Decision note: delete means gone (D6)

`DELETE /documents/:id` runs in one transaction. It removes the file, chunks, embeddings, full-text vectors, summary, suggested questions, content hash and citations (including quoted snippets), and every other version stored under the same name. Chat answers that cited the document are kept as placeholders (status `removed`, text cleared), conversation titles that depended on it reset to "Untitled", and its id is dropped from conversation scopes. Any running ingestion job is cancelled first. A post-delete leak test runs in CI.

Limit: the database provider (e.g. Neon) may keep backups for a short window that we do not control.

## Decision note: newer versions replace older ones

Uploading a file whose name already exists returns `409 replace_required`. The client then calls `POST /documents/:id/replace` (next version, same name) or re-uploads with `?keepBoth=true` (stored as "name (2).ext"). A new version is ingested as not current, so the old one keeps answering until the new one is ready. Then one transaction deletes the old version's chunks and file and flips the new one to current; a failed replacement leaves the old version untouched. Old chat answers keep their citations, labelled with the version they cited.

## Decision note: cost guards

Free-tier quotas are protected by per-IP and per-user per-minute limits, per-user and global daily caps on LLM calls (UTC day), and a circuit breaker that opens when the provider reports 429. All are configurable (`RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL`). Counters are in memory (single process); a restart only resets them. Blocked requests return `{error:{code,message,retryAfterSeconds}}` and make no LLM call; uploads and browsing keep working.

## Decision note: refuse rather than guess (D1, D2, D9)

`POST /conversations/:id/messages` runs: rewrite a follow-up into a standalone query (fast model, only when there is history), hybrid retrieval, a relevance gate on raw cosine, one grounded generation call, and quote verification. The answer is returned complete (no streaming) and stored only if at least one quoted passage appears verbatim in a retrieved chunk of the asking user; otherwise a refusal is stored with the closest passages and the threshold. Every LLM call is charged against the daily budget first; provider failures store nothing.
