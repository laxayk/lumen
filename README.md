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
