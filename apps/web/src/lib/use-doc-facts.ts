'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatApi } from './chat-api';
import type { LibDoc } from './library-model';
import { pageList } from './pages-warning';

type Facts = Pick<LibDoc, 'tables' | 'injection' | 'emptyPages' | 'lowConfidencePages'>;

/**
 * The documents list has no table/injection data, so ready documents fetch their summary lazily (once per
 * document id, two at a time) and the cards show "Tables detected" and "Instruction-like text found" from it.
 * A summary that is still "pending" (the scan has not run yet) is looked at again a few seconds later.
 */
export function useDocFacts(items: LibDoc[]): LibDoc[] {
  const [facts, setFacts] = useState<Record<string, Facts>>({});
  const inFlight = useRef(new Set<string>());
  const attempts = useRef(new Map<string, number>());
  const [nudge, setNudge] = useState(0);

  const wanted = items
    .filter((d) => d.status === 'ready' && !d.uploading && !(d.id in facts))
    .map((d) => d.id);
  const wantedKey = wanted.join(',');

  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const queue = wanted.filter((id) => !inFlight.current.has(id)).slice(0, 2);
    for (const id of queue) {
      inFlight.current.add(id);
      chatApi.summary(id).then(
        (s) => {
          inFlight.current.delete(id);
          if (cancelled) return;
          const n = (attempts.current.get(id) ?? 0) + 1;
          attempts.current.set(id, n);
          if (s.status === 'pending' && n < 10) {
            timers.push(setTimeout(() => setNudge((x) => x + 1), 3000));
            return;
          }
          setFacts((f) => ({
            ...f,
            [id]: {
              tables: s.facts.tablesDetected,
              injection: s.injectionFindings.length,
              emptyPages: pageList(s.facts, 'emptyPages').length
                ? pageList(s.facts, 'emptyPages')
                : pageList(s, 'emptyPages'),
              lowConfidencePages: pageList(s.facts, 'lowConfidencePages').length
                ? pageList(s.facts, 'lowConfidencePages')
                : pageList(s, 'lowConfidencePages')
            }
          }));
        },
        () => {
          inFlight.current.delete(id);
          if (!cancelled) setFacts((f) => ({ ...f, [id]: {} })); // no badges rather than a retry storm
        }
      );
    }
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      for (const id of queue) inFlight.current.delete(id);
    };
  }, [wantedKey, nudge]);

  return useMemo(() => items.map((d) => (facts[d.id] ? { ...d, ...facts[d.id] } : d)), [items, facts]);
}
