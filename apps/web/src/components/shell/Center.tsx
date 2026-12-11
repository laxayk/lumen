'use client';
import { useRouter } from 'next/navigation';
import { Fragment } from 'react';
import { setPanel, togglePanel } from '@/lib/panel-store';
import type { MockMessage } from '@/lib/mock/workspace';
import { Icon } from '../Icon';
import { useHtmlAttr } from '../useHtmlAttr';
import { Badge } from '../ui';

export function Center({
  demo,
  title,
  readyCount,
  thread,
  litId,
  onCite,
  onToggleSidebar,
  sidebarOpen
}: {
  demo: boolean;
  title: string;
  readyCount: number;
  thread: MockMessage[];
  litId: string | null;
  onCite: (id: string) => void;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
}) {
  const panel = useHtmlAttr<'open' | 'collapsed'>('data-panel', 'open');
  const router = useRouter();
  const hasDocs = demo;

  return (
    <main className="pane center" id="main">
      <div className="topbar">
        <button
          type="button"
          className="icon-btn"
          title="Show or hide library"
          aria-label="Show or hide library"
          aria-expanded={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <Icon name="menu" />
        </button>
        <h1>{title}</h1>
        <span className="scope">
          <Icon name="layers" />
          {hasDocs ? `All documents · ${readyCount} ready` : 'No documents yet'}
          <Icon name="down" style={{ color: 'var(--faint)' }} />
        </span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          <Badge icon="lock">Only you can see this</Badge>
          <button
            type="button"
            className="icon-btn"
            title="Show or hide sources panel (])"
            aria-label="Show or hide sources panel"
            aria-keyshortcuts="]"
            aria-expanded={panel === 'open'}
            aria-controls="sources-panel"
            onClick={togglePanel}
          >
            <Icon name="panel" />
          </button>
          <button type="button" className="icon-btn" title="More" aria-label="More" disabled>
            <Icon name="moreh" />
          </button>
        </span>
      </div>

      {hasDocs ? (
        <div className="chat">
          <div className="thread">
            {thread.map((m, i) =>
              m.kind === 'user' ? (
                <div key={i} className="msg-user">
                  {m.text}
                </div>
              ) : (
                <div key={i} className="answer">
                  <div className="head">
                    <span className="dot" />
                    GROUNDED ANSWER
                  </div>
                  {m.paras.map((p, j) => (
                    <p key={j} style={p.muted ? { color: 'var(--muted)', fontSize: 13 } : undefined}>
                      {p.segs.map((s, k) =>
                        s.t === 'b' ? (
                          <b key={k}>{s.v}</b>
                        ) : s.t === 'cite' ? (
                          <button
                            key={k}
                            type="button"
                            className={`cite${litId === s.src ? ' on' : ''}`}
                            aria-label={`Show source ${s.src.replace('s', '')}`}
                            onClick={() => onCite(s.src)}
                          >
                            {s.src.replace('s', '')}
                          </button>
                        ) : (
                          <Fragment key={k}>{s.v}</Fragment>
                        )
                      )}
                    </p>
                  ))}
                  {m.table && (
                    <div className="tablewrap">
                      <table>
                        <thead>
                          <tr>
                            {m.table.head.map((h, c) => (
                              <th key={h} className={c > 0 ? 'num' : undefined}>
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {m.table.rows.map((r, ri) => (
                            <tr key={ri} className={ri === m.table?.highlight ? 'hl' : undefined}>
                              {r.map((cell, c) => (
                                <td key={c} className={c > 0 ? 'num' : undefined}>
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {m.caveat && (
                    <div className="caveat">
                      <Icon name="info" />
                      <span>{m.caveat}</span>
                    </div>
                  )}
                  <div className="foot">
                    <Badge tone="good" icon="shield">
                      Quotes verified
                    </Badge>
                    <span>{m.foot}</span>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      ) : (
        <div className="empty">
          <div>
            <div className="orb-wrap">
              <div className="orb" />
            </div>
            <h2>Light up your documents</h2>
            <p>
              Drop a contract, report or manual anywhere on this page. Lumen reads it and answers from it,
              with the proof.
            </p>
            <div className="sugg" style={{ justifyContent: 'center' }}>
              {/* Upload arrives in a later ticket; the sample button loads the mock layer. */}
              <button type="button" aria-disabled="true" title="Uploading arrives in an upcoming update">
                Upload a PDF
              </button>
              <button type="button" onClick={() => router.push('/app?demo=1')}>
                Try a sample document
              </button>
              <button type="button" onClick={() => setPanel('open')}>
                How does Lumen stay private?
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="composer-wrap">
        <div className="composer">
          <label htmlFor="composer-input" className="sr-only-label">
            Ask a question about your documents
          </label>
          <textarea
            id="composer-input"
            placeholder={hasDocs ? 'Ask anything about your documents…' : 'Add a document to start asking…'}
            rows={1}
            disabled={!hasDocs}
          />
          <button type="button" className="btn ghost sm" disabled={!hasDocs}>
            <Icon name="layers" />
            All documents
          </button>
          {/* Sending is wired in the chat ticket. */}
          <button type="button" className="send" aria-label="Send" disabled>
            <Icon name="send" />
          </button>
        </div>
        <div className="composer-hint">
          <span>Answers come only from your documents, with sources.</span>
          <span>
            <kbd>↵</kbd> send · <kbd>⇧↵</kbd> newline
          </span>
        </div>
      </div>
    </main>
  );
}
