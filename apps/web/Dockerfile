# syntax=docker/dockerfile:1
# Lumen web (Next.js). Build context is the repository root:  docker build -f apps/web/Dockerfile .
# Verified: built and run on macOS (Colima, linux/arm64). Not verified on linux/amd64.
#
# Uses `next start` rather than the standalone output because enabling `output: 'standalone'`
# means editing apps/web/next.config.ts. API_URL is read by next.config.ts when the rewrites are
# computed at BUILD time, so it is a build argument (the compose service name `api` by default).

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --workspace @lumen/web --workspace @lumen/shared --include-workspace-root
COPY packages/shared packages/shared
COPY apps/web apps/web
ARG API_URL=http://api:4000
ENV API_URL=$API_URL \
    NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @lumen/web

FROM node:22-bookworm-slim AS runtime
# API_URL is needed at RUNTIME too: server components (the /app route guard) call the API directly.
# Without it they fall back to localhost:4000, which does not exist inside the container, and every
# logged-in user is bounced back to /login (found by actually running the compose stack).
ARG API_URL=http://api:4000
ENV API_URL=$API_URL \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["npm", "run", "start", "-w", "@lumen/web"]
