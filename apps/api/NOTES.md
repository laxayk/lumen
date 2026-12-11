# API deployment notes

- **Set `NODE_ENV=production` on the host.** It turns on the `Secure` flag of the `lumen_session` cookie, `trust proxy` (so per-IP rate limits see the real client address behind Railway/Render) and the check that rejects the `.env.example` placeholder `SESSION_SECRET`. The API does not warn when it is unset, so a forgotten variable silently means non-Secure cookies.
- `SESSION_SECRET` was removed: sessions are 256-bit random tokens stored as SHA-256 hashes, so a pepper adds nothing, and nothing in the code read it. Old `.env` files that still contain it are ignored.
- `TRUST_PROXY` = number of proxy hops that set `X-Forwarded-For` (Vercel rewrite + Railway = 2). Rate limits key on the client IP, so a wrong value makes everyone share one bucket (too low) or lets clients spoof IPs (too high). Default: 1 in production, 0 otherwise.
- All API responses carry `Cache-Control: no-store`. Expired sessions are purged on boot and hourly.
- Migrations (0003 adds a unique live-sha256 index that closes the concurrent-upload race) are applied with `npm run db:migrate` (idempotent; `drizzle/` holds the SQL). `0001_owner_integrity.sql` was reordered by hand so the unique constraints exist before the composite foreign keys that reference them.
- Guard and limit settings: `RATE_UPLOAD_PER_MIN`, `RATE_CHAT_PER_MIN`, `RATE_IP_PER_MIN`, `LLM_DAILY_PER_USER`, `LLM_DAILY_GLOBAL`, `INGEST_CONCURRENCY`.
