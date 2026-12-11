import type { Express } from 'express';

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
  /** true for app.use(router) with no path prefix */
  slash?: boolean;
}

/**
 * Every route registered in the app as "METHOD /path" (Express 5: app.router.stack).
 * Routers must be mounted at the root; a prefixed mount would make this walker report wrong
 * paths and let routes escape the isolation inventory, so it throws instead.
 */
export function listRoutes(app: Express): string[] {
  const out: string[] = [];
  const walk = (stack: Layer[]): void => {
    for (const layer of stack) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) out.push(`${m.toUpperCase()} ${layer.route.path}`);
      } else if (layer.handle?.stack) {
        if (!layer.slash)
          throw new Error('A router is mounted under a path prefix; extend listRoutes() to handle it.');
        walk(layer.handle.stack);
      }
    }
  };
  walk((app as unknown as { router: { stack: Layer[] } }).router.stack);
  return [...new Set(out)].sort();
}
