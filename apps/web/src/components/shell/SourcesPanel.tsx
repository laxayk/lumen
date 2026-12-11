'use client';
import type { Citation, ClosestPassage, ContextChunk, Message } from '@lumen/shared';
import { useEffect, useState } from 'react';
import { chatApi } from '@/lib/chat-api';
import { highlight } from '@/lib/highlight';
import { togglePanel } from '@/lib/panel-store';
import { Icon } from '../Icon';
import { SpotCard } from '../ui';

export type PanelTab = 'sources' | 'summary';

function Passage({ citation }: { citation: Citation }) {
  const parts = highlight(citation.passage, citation.quote);
  return (
    <div className="passage" style={{ whiteSpace: 'pre-line' }}>
      {parts.map((p, i) => (p.hit ? <mark key={i}>{p.v}</mark> : <span key={i}>{p.v}</span>))}
    </div>
  );
}

function ContextBlock({ chunks }: { chunks: ContextChunk[] }) {
  return (
    <div className="ctx" data-testid="context">
      <b>Context</b>
      {chunks.map((c) =>
        c.isCited ? (
          <mark key={c.id} style={{ whiteSpace: 'pre-line' }}>
            {c.text}{' '}
          </mark>
        ) : (
          <span key={c.id} style={{ whiteSpace: 'pre-line' }}>
            {c.text}{' '}
          </span>
        )
      )}
    </div>
  );
}

/** Loads neighbouring chunks on demand ("View in context", decision D13). */
function useChunkContext(documentId: string | null, chunkId: string | null) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{
    phase: 'idle' | 'loading' | 'error' | 'done';
    chunks: ContextChunk[];
  }>({
    phase: 'idle',
    chunks: []
  });
  useEffect(() => {
    if (!open || !documentId || !chunkId || state.phase !== 'idle') return;
    setState({ phase: 'loading', chunks: [] });
    chatApi.chunkContext(documentId, chunkId).then(
      (chunks) => setState({ phase: 'done', chunks }),
      () => setState({ phase: 'error', chunks: [] })
    );
  }, [open, documentId, chunkId, state.phase]);
  return { open, setOpen, state, retry: () => setState({ phase: 'idle', chunks: [] }) };
}

function SourceCard({
  c,
  stateClass,
  onLight
}: {
  c: Citation;
  stateClass: string;
  onLight: (n: number) => void;
}) {
  const removed = c.quoteRemoved || !c.documentId || !c.chunkId;
  const ctx = useChunkContext(removed ? null : c.documentId, removed ? null : c.chunkId);
  return (
    <SpotCard
      className={`src${stateClass}`}
      data-source-n={c.n}
      aria-current={stateClass === ' active' ? 'true' : undefined}
    >
      <div className="sh">
        <span className="cite" style={{ cursor: 'default' }}>
          {c.n}
        </span>
        <b className="truncate">{c.documentName}</b>
        <span className="badge v">v{c.version}</span>
        <span style={{ marginLeft: 'auto' }}>p. {c.page}</span>
      </div>
      {c.section && (
        <div className="pagehint">
          <Icon name="book" />
          {c.section}
        </div>
      )}
      {removed ? (
        <div className="passage" style={{ fontStyle: 'italic' }}>
          This source was deleted, so its text is no longer available.
        </div>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-label={`Light up source ${c.n}`}
          onClick={() => onLight(c.n)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onLight(c.n);
            }
          }}
        >
          <Passage citation={c} />
        </div>
      )}
      {ctx.open && ctx.state.phase === 'loading' && <div className="ctx">Loading context…</div>}
      {ctx.open && ctx.state.phase === 'error' && (
        <div className="ctx" role="alert">
          Couldn&apos;t load the surrounding text.{' '}
          <button type="button" className="ctxlink" onClick={ctx.retry}>
            Try again
          </button>
        </div>
      )}
      {ctx.open && ctx.state.phase === 'done' && <ContextBlock chunks={ctx.state.chunks} />}
      {!removed && (
        <button
          type="button"
          className="ctxlink"
          aria-expanded={ctx.open}
          onClick={() => ctx.setOpen(!ctx.open)}
        >
          <Icon name="eye" />
          {ctx.open ? 'Hide context' : 'View in context'}
        </button>
      )}
    </SpotCard>
  );
}

function ClosestCard({ p, threshold }: { p: ClosestPassage; threshold?: number }) {
  return (
    <SpotCard className="src">
      <div className="sh">
        <b className="truncate">{p.documentName}</b>
        <span className="badge v">v{p.version}</span>
        <span style={{ marginLeft: 'auto' }}>p. {p.page}</span>
      </div>
      {p.section && (
        <div className="pagehint">
          <Icon name="book" />
          {p.section}
        </div>
      )}
      <div className="passage">{p.snippet}</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11.5, color: 'var(--cool)' }}>
        <span className="badge cool">relevance {p.score.toFixed(2)}</span>
        {threshold !== undefined && <span>needs {threshold.toFixed(2)} to answer</span>}
      </div>
    </SpotCard>
  );
}

function HowItWorks() {
  return (
    <SpotCard className="summary" style={{ marginTop: 6 }}>
      <h4>How answers work</h4>
      <div style={{ display: 'grid', gap: 12 }}>
        {(
          [
            ['search', 'Lumen finds the passages that match your question.'],
            [
              'shield',
              'It writes an answer only from those passages and checks every quote against the file.'
            ],
            ['eye', 'Sources appear here. Click a citation to light up the exact passage.']
          ] as const
        ).map(([icon, text]) => (
          <div key={icon} style={{ display: 'flex', gap: 10 }}>
            <Icon name={icon} style={{ color: 'var(--amber)', marginTop: 3 }} />
            <span>{text}</span>
          </div>
        ))}
      </div>
    </SpotCard>
  );
}

function SourcesTab({
  message,
  litN,
  onLight
}: {
  message: Message | null;
  litN: number | null;
  onLight: (n: number) => void;
}) {
  if (!message) return <HowItWorks />;
  if (message.status === 'refused' && message.refusal) {
    const { closest, threshold } = message.refusal;
    return (
      <div className="flex flex-col gap-3">
        <div className="section-label">
          <span>Closest passages</span>
          <span>not enough</span>
        </div>
        {closest.length === 0 && (
          <p style={{ color: 'var(--muted)' }}>Nothing in your documents came close.</p>
        )}
        {closest.map((p, i) => (
          <ClosestCard key={i} p={p} threshold={i === 0 ? threshold : undefined} />
        ))}
      </div>
    );
  }
  if (message.status === 'removed') {
    return (
      <SpotCard className="summary" style={{ marginTop: 6 }}>
        <h4>Sources removed</h4>
        <p>The documents behind this answer were deleted, so there is nothing left to show.</p>
      </SpotCard>
    );
  }
  if (message.citations.length === 0) return <HowItWorks />;
  return (
    <div className="flex flex-col gap-3">
      <div className="section-label">
        <span>Where this came from</span>
        <span>
          {message.citations.length} passage{message.citations.length === 1 ? '' : 's'}
        </span>
      </div>
      {message.citations.map((c) => (
        <SourceCard
          key={`${message.id}-${c.n}`}
          c={c}
          stateClass={litN === null ? '' : litN === c.n ? ' active' : ' dim'}
          onLight={onLight}
        />
      ))}
    </div>
  );
}

export function SourcesPanel({
  tab,
  onTab,
  message,
  litN,
  onLight
}: {
  tab: PanelTab;
  onTab: (t: PanelTab) => void;
  message: Message | null;
  litN: number | null;
  onLight: (n: number) => void;
}) {
  return (
    <aside className="pane sources" id="sources-panel" aria-label="Sources and summary">
      <div className="tabs" role="tablist" aria-label="Right panel">
        {(['sources', 'summary'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`tabpanel-${t}`}
            onClick={() => onTab(t)}
          >
            {t === 'sources' ? 'Sources' : 'Summary'}
          </button>
        ))}
      </div>

      <div id={`tabpanel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'sources' ? (
          <SourcesTab message={message} litN={litN} onLight={onLight} />
        ) : (
          <SpotCard className="summary" style={{ marginTop: 6 }}>
            <h4>Summary</h4>
            <p>Document summaries arrive in the next update.</p>
          </SpotCard>
        )}
      </div>

      <div className="rail">
        <button
          type="button"
          className="icon-btn"
          title="Open sources panel (])"
          aria-label="Open sources panel"
          aria-keyshortcuts="]"
          aria-controls="sources-panel"
          onClick={togglePanel}
        >
          <Icon name="panel" />
        </button>
        <span className="railtxt">Sources</span>
      </div>
    </aside>
  );
}
