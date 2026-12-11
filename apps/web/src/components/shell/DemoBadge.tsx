'use client';
import { useEffect, useState } from 'react';

/**
 * Shown only when the API reports `llm: "fake"` (LLM_MODE=fake, never in production): answers are
 * copied passages, not written by a language model. GET /health goes through the /api proxy.
 */
export function DemoBadge() {
  const [fake, setFake] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch('/api/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { llm?: unknown } | null) => alive && setFake(b?.llm === 'fake'))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!fake) return null;
  return (
    <div
      role="status"
      data-testid="demo-badge"
      className="fixed bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full border border-amber-500/60 bg-amber-100 px-3 py-1 text-xs font-medium text-amber-950 shadow-md dark:bg-amber-900 dark:text-amber-50"
    >
      Demo mode: extractive answers, no real language model
    </div>
  );
}
