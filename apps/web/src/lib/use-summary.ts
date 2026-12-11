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
    setState({ phase: 'loading' });
    chatApi.summary(documentId).then(
      (summary) => !cancelled && setState({ phase: 'done', summary }),
      () => !cancelled && setState({ phase: 'error' })
    );
    return () => {
      cancelled = true;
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
