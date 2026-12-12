import type { NextConfig } from 'next';

import { readFileSync } from 'node:fs';

// `next dev` only reads apps/web/.env*, but the repo keeps one .env at the root. Take API_URL (and
// nothing else: the root file also holds server secrets) from there when it is not already set.
if (!process.env.API_URL) {
  try {
    const m = /^API_URL=(.+)$/m.exec(readFileSync(new URL('../../.env', import.meta.url), 'utf8'));
    if (m?.[1]) process.env.API_URL = m[1].trim().replace(/^["']|["']$/g, '');
  } catch {
    /* no root .env: the default below applies */
  }
}

// The browser only ever talks to same-origin /api/*; Next proxies it to the Express API.
// That keeps the session cookie first-party (no CORS, no third-party cookie rules).
const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // @lumen/shared ships TypeScript source (main: src/index.ts).
  transpilePackages: ['@lumen/shared'],
  // Next buffers proxied request bodies and silently TRUNCATES past this limit (default 10 MiB, i.e. exactly
  // the max upload before multipart overhead). Uploads are capped at 10 MB by the API, so allow headroom.
  experimental: { proxyClientMaxBodySize: '16mb' },
  // Static design pages live in public/design (linked from the README, not from the app UI).
  // A redirect, not a rewrite, so the hub's relative links resolve under /design/.
  async redirects() {
    return [{ source: '/design', destination: '/design/index.html', permanent: false }];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }];
  }
};

export default nextConfig;
