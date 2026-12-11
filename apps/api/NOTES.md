# API deployment notes

- **Set `NODE_ENV=production` on the host.** It turns on the `Secure` flag of the `lumen_session` cookie, `trust proxy` (so per-IP rate limits see the real client address behind Railway/Render) and the check that rejects the `.env.example` placeholder `SESSION_SECRET`. The API does not warn when it is unset, so a forgotten variable silently means non-Secure cookies.
- `SESSION_SECRET` must be at least 32 random characters and must not start with `change-me` in production.
- Migrations are applied with `npm run db:migrate` (idempotent; `drizzle/` holds the SQL). `0001_owner_integrity.sql` was reordered by hand so the unique constraints exist before the composite foreign keys that reference them.
- Guard and limit settings: `RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL`, `INGEST_CONCURRENCY`.
