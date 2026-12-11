import type { DocumentDto } from '@lumen/shared';
import { pageList } from './pages-warning';

/** What the sidebar shows for one document name (all of its versions collapsed into one card). */
export type LibDoc = {
  /** Id of the version the card represents (the current one, or the newest if none is current yet). */
  id: string;
  name: string;
  version: number;
  status: 'processing' | 'ready' | 'failed';
  pages: number | null;
  createdAt: string;
  /** Plain-language progress while processing, e.g. "Embedding page 3 of 12". */
  progressLabel: string | null;
  /** 0..100 while processing. */
  progressPct: number | null;
  /** User-readable failure reason when the card's own version failed. */
  error: string | null;
  /** A newer version of this document is being processed (Replace in flight). */
  updating: { version: number; label: string | null; pct: number | null } | null;
  /** A newer version failed; the current one is unchanged. */
  failedUpdate: { version: number; error: string } | null;
  /** From the documents list (card facts). */
  tables?: number;
  injection?: number;
  /** Optional page lists the API may send (documents with unreadable pages). */
  emptyPages?: number[];
  lowConfidencePages?: number[];
  /** Local-only card for an upload that has not been accepted by the server yet. */
  uploading?: boolean;
};

const STAGE_PCT = { queued: 4, parsing: 25, embedding: 65, saving: 92 } as const;

export function progressPct(p: DocumentDto['progress']): number | null {
  if (!p) return null;
  if (p.page !== null && p.totalPages) {
    // reading/embedding pages fills 8%..90%, the remaining stages fill the rest
    return Math.round(8 + Math.min(1, p.page / p.totalPages) * 82);
  }
  return STAGE_PCT[p.stage];
}

const progressOf = (d: DocumentDto) => ({
  label: d.progress?.label ?? (d.status === 'processing' ? 'Waiting to start…' : null),
  pct: d.status === 'processing' ? (progressPct(d.progress) ?? 4) : null
});

/** Collapses versions that share a name into one card. The API hides superseded ready versions already. */
export function toLibDocs(docs: DocumentDto[]): LibDoc[] {
  const byName = new Map<string, DocumentDto[]>();
  for (const d of docs) byName.set(d.name, [...(byName.get(d.name) ?? []), d]);
  const out: LibDoc[] = [];
  for (const versions of byName.values()) {
    const sorted = [...versions].sort((a, b) => b.version - a.version);
    const current = sorted.find((d) => d.isCurrent && d.status === 'ready');
    const shown = current ?? sorted[0];
    if (!shown) continue;
    const newer = current ? sorted.filter((d) => d.version > current.version) : [];
    const processing = newer.find((d) => d.status === 'processing');
    const failed = newer.find((d) => d.status === 'failed');
    const own = progressOf(shown);
    out.push({
      id: shown.id,
      name: shown.name,
      version: shown.version,
      status: shown.status,
      pages: shown.pages,
      createdAt: shown.createdAt,
      tables: shown.tablesDetected,
      injection: shown.injectionCount,
      emptyPages: pageList(shown, 'emptyPages'),
      lowConfidencePages: pageList(shown, 'lowConfidencePages'),
      progressLabel: own.label,
      progressPct: own.pct,
      error: shown.status === 'failed' ? (shown.error ?? 'Processing failed.') : null,
      updating: processing
        ? {
            version: processing.version,
            label: progressOf(processing).label,
            pct: progressOf(processing).pct
          }
        : null,
      failedUpdate:
        !processing && failed
          ? { version: failed.version, error: failed.error ?? 'Processing failed.' }
          : null
    });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const POLL_MIN_MS = 1000;
const POLL_MAX_MS = 5000;
/** Back-off for status polling: speed up again when something changed, otherwise slow down to 5s. */
export function nextPollDelay(previous: number, changed: boolean): number {
  if (changed) return POLL_MIN_MS;
  return Math.min(POLL_MAX_MS, Math.round(previous * 1.5));
}
export const POLL_START_MS = POLL_MIN_MS;

export function hasInFlight(docs: DocumentDto[]): boolean {
  return docs.some((d) => d.status === 'processing');
}

/** "2 hours ago", "yesterday", "3 days ago". */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function docMeta(d: LibDoc, now?: number): string {
  if (d.status === 'processing') return d.progressLabel ?? 'Processing…';
  if (d.status === 'failed') return d.error ?? 'Processing failed.';
  const pages = d.pages ? `${d.pages} page${d.pages === 1 ? '' : 's'} · ` : '';
  return `${pages}${relativeTime(d.createdAt, now)}`;
}
