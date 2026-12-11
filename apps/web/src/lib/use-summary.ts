'use client';
import type { DocumentSummary } from '@lumen/shared';
import { useCallback, useEffect, useState } from 'react';
import { chatApi } from './chat-api';

export type SummaryState =
  { phase: 'idle' } | { phase: 'loading' } | { phase: 'error' } | { phase: 'done'; summary: DocumentSummary };

/** Loads a document's AI-generated summary. `retry` asks the server to regenerate a failed one. */
export function useSummary(documentId: string | null) {
  const [state, setState] = useState<SummaryState>({ phase: 'idle' });
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    if (!documentId) {
      setState({ phase: 'idle' });
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ phase: 'loading' });
    // "pending" means the scan/summary has not run yet: look again a few times (3s apart) before giving up.
    const load = (attempt: number) =>
      chatApi.summary(documentId).then(
        (summary) => {
          if (cancelled) return;
          setState({ phase: 'done', summary });
          if (summary.status === 'pending' && attempt < 12)
            timer = setTimeout(() => void load(attempt + 1), 3000);
        },
        () => !cancelled && setState({ phase: 'error' })
      );
    void load(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [documentId]);

  const retry = useCallback(async () => {
    if (!documentId) return;
    setRetrying(true);
    try {
      setState({ phase: 'done', summary: await chatApi.retrySummary(documentId) });
    } catch {
      setState({ phase: 'error' });
    } finally {
      setRetrying(false);
    }
  }, [documentId]);

  return { state, retry, retrying };
}
