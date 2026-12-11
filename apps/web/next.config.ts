import type { NextConfig } from 'next';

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
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/:path*` }];
  }
};

export default nextConfig;
