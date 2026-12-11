'use client';
import { useState } from 'react';
import { togglePanel } from '@/lib/panel-store';
import type { MockSource } from '@/lib/mock/workspace';
import { Icon } from '../Icon';
import { SpotCard } from '../ui';

type Tab = 'sources' | 'summary';

export function SourcesPanel({
  demo,
  sources,
  litId,
  onLight
}: {
  demo: boolean;
  sources: MockSource[];
  litId: string | null;
  onLight: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('sources');
  const [ctxOpen, setCtxOpen] = useState<Set<string>>(new Set(['s1']));

  const toggleCtx = (id: string) =>
    setCtxOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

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
            onClick={() => setTab(t)}
          >
            {t === 'sources' ? 'Sources' : 'Summary'}
          </button>
        ))}
      </div>

      {tab === 'summary' ? (
        <div id="tabpanel-summary" role="tabpanel" aria-labelledby="tab-summary">
          <SpotCard className="summary">
            <h4>Summary</h4>
            <p>
              {demo
                ? 'Document summaries, topics and suggested questions appear here once documents are processed.'
                : 'Select a document to see its AI-generated summary, main topics and suggested questions.'}
            </p>
          </SpotCard>
        </div>
      ) : demo ? (
        <div
          id="tabpanel-sources"
          role="tabpanel"
          aria-labelledby="tab-sources"
          className="flex flex-col gap-3"
        >
          <div className="section-label">
            <span>Where this came from</span>
            <span>{sources.length} passages</span>
          </div>
          {sources.map((s) => {
            const state = litId ? (litId === s.id ? ' active' : ' dim') : '';
            const open = ctxOpen.has(s.id) && !!s.context;
            return (
              <SpotCard
                key={s.id}
                className={`src${state}`}
                data-source-id={s.id}
                aria-current={litId === s.id ? 'true' : undefined}
              >
                <div className="sh">
                  <span className="cite" style={{ cursor: 'default' }}>
                    {s.n}
                  </span>
                  <b>{s.doc}</b>
                  {s.version && <span className="badge v">{s.version}</span>}
                  <span style={{ marginLeft: 'auto' }}>{s.page}</span>
                </div>
                <div className="pagehint">
                  <Icon name={s.where.icon} />
                  {s.where.label}
                </div>
                <div
                  className="passage"
                  role="button"
                  tabIndex={0}
                  aria-label={`Light up source ${s.n}`}
                  onClick={() => onLight(s.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onLight(s.id);
                    }
                  }}
                >
                  {s.passage.map((p, i) => (
                    <span key={i}>
                      {p.hit ? <mark>{p.v}</mark> : p.v}
                      {p.br && <br />}
                    </span>
                  ))}
                </div>
                {open && s.context && (
                  <div className="ctx">
                    <b>Context</b>
                    {s.context.map((p, i) =>
                      p.hit ? <mark key={i}>{p.v}</mark> : <span key={i}>{p.v}</span>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="ctxlink"
                  aria-expanded={open}
                  onClick={() => toggleCtx(s.id)}
                  disabled={!s.context}
                  style={!s.context ? { opacity: 0.6, cursor: 'default' } : undefined}
                >
                  <Icon name="eye" />
                  {open ? 'Hide context' : 'View in context'}
                </button>
              </SpotCard>
            );
          })}
        </div>
      ) : (
        <div id="tabpanel-sources" role="tabpanel" aria-labelledby="tab-sources">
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
        </div>
      )}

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
