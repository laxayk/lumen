# syntax=docker/dockerfile:1
# Lumen API. Build context is the repository root:  docker build -f apps/api/Dockerfile .
# Verified: built and run on macOS (Colima, linux/arm64). Not verified on linux/amd64.

# ---- dependencies (API + shared workspaces only) ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json
# The API runs through tsx (a devDependency), so dev dependencies are kept on purpose.
RUN npm ci --workspace @lumen/api --workspace @lumen/shared --include-workspace-root

# ---- bake the embedding model into the image ----
FROM deps AS model
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
ENV EMBED_CACHE_DIR=/models
RUN npx tsx apps/api/scripts/warm-model.ts

# ---- runtime ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    EMBED_CACHE_DIR=/models
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=model /models /models
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN chown -R node:node /app /models
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations are idempotent; they run on every start, then the server.
CMD ["sh", "-c", "npm run db:migrate -w @lumen/api && exec npm run start -w @lumen/api"]
