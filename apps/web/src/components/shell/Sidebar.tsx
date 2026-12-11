'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Conversation } from '@lumen/shared';
import { authApi, type User } from '@/lib/api';
import { docMeta, type LibDoc } from '@/lib/library-model';
import { pagesWarning } from '@/lib/pages-warning';
import { displayNameFromEmail, initialsFromEmail } from '@/lib/validation';
import { Icon } from '../Icon';
import { ThemeToggle } from '../ThemeToggle';
import { Brand } from '../Logo';
import { Badge, SpotCard } from '../ui';

export function Sidebar({
  user,
  docs,
  loaded,
  activeDocId,
  onSelectDoc,
  conversations,
  activeConversationId,
  onOpenConversation,
  onDeleteConversation,
  onNewChat,
  onPickFiles,
  onReplace,
  onDelete
}: {
  user: User;
  docs: LibDoc[];
  loaded: boolean;
  activeDocId: string | null;
  onSelectDoc: (id: string) => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: () => void;
  onPickFiles: () => void;
  onReplace: (doc: LibDoc) => void;
  onDelete: (doc: LibDoc) => void;
}) {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    try {
      await authApi.logout();
    } catch {
      /* even if the call fails, leave: the guard will bounce us back if the session is still alive */
    }
    router.replace('/login');
    router.refresh();
  }

  return (
    <aside className="pane sidebar" aria-label="Library">
      <Brand href="/app" />
      <button type="button" className="btn primary" style={{ justifyContent: 'center' }} onClick={onNewChat}>
        <Icon name="plus" /> New chat
        <kbd
          style={{
            marginLeft: 'auto',
            background: 'rgba(0,0,0,.12)',
            borderColor: 'rgba(0,0,0,.15)',
            color: '#2a2540'
          }}
        >
          ⌘K
        </kbd>
      </button>

      <button type="button" className="dropzone" onClick={onPickFiles} style={{ textAlign: 'left' }}>
        <div className="orbmini">
          <Icon name="upload" />
        </div>
        <div>
          <b style={{ color: 'var(--text)', fontWeight: 600 }}>Drop files to add</b>
          <br />
          PDF, DOCX, TXT, MD · up to 10 MB
        </div>
      </button>

      {conversations.length > 0 && (
        <>
          <div className="section-label">
            <span>Chats</span>
            <span>{conversations.length}</span>
          </div>
          <nav className="convlist" aria-label="Conversations">
            {conversations.map((c) => (
              <div key={c.id} className={`conv${c.id === activeConversationId ? ' active' : ''}`}>
                <button
                  type="button"
                  title={c.title}
                  aria-current={c.id === activeConversationId ? 'page' : undefined}
                  onClick={() => onOpenConversation(c.id)}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="Delete chat"
                  aria-label={`Delete chat ${c.title}`}
                  onClick={() => onDeleteConversation(c.id)}
                >
                  <Icon name="trash" />
                </button>
              </div>
            ))}
          </nav>
        </>
      )}
      <div className="section-label">
        <span>Library</span>
        <span>{docs.length}</span>
      </div>
      <div className="doclist" role={docs.length > 0 ? 'list' : undefined} aria-busy={!loaded}>
        {!loaded &&
          [0, 1, 2].map((i) => (
            <div key={i} className="spot doc" aria-hidden="true">
              <div className="row">
                <div className="skel" style={{ width: 30, height: 34 }} />
                <div style={{ flex: 1, display: 'grid', gap: 6 }}>
                  <div className="skel" style={{ height: 12, width: '70%' }} />
                  <div className="skel" style={{ height: 10, width: '45%' }} />
                </div>
              </div>
            </div>
          ))}
        {loaded && docs.length === 0 && (
          <p style={{ color: 'var(--faint)', fontSize: 12.5, padding: '2px 6px' }}>
            Nothing here yet. Your documents will appear here, private to you.
          </p>
        )}
        {docs.map((d) => (
          <SpotCard
            key={d.id}
            role="listitem"
            data-doc-name={d.name}
            className={`doc ${d.status}${d.id === activeDocId ? ' active' : ''}`}
            // The whole card selects the document (the name button stays for keyboard users).
            style={!d.uploading && d.status === 'ready' ? { cursor: 'pointer' } : undefined}
            onClick={() => {
              if (!d.uploading && d.status === 'ready') onSelectDoc(d.id);
            }}
          >
            <div className="row">
              <div className="ico">
                <Icon name={d.status === 'failed' ? 'alert' : 'file'} />
              </div>
              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  className="name block max-w-full text-left"
                  title={d.name}
                  disabled={d.uploading || d.status !== 'ready'}
                  onClick={() => onSelectDoc(d.id)}
                  aria-current={d.id === activeDocId ? 'true' : undefined}
                >
                  {d.name}
                </button>
                <div className="meta" style={d.status === 'failed' ? { color: 'var(--bad)' } : undefined}>
                  {docMeta(d)}
                </div>
              </div>
              {!d.uploading && (d.status === 'ready' || d.status === 'failed') && (
                <div className="tools" onClick={(e) => e.stopPropagation()}>
                  {d.status === 'ready' && !d.updating && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Replace with new version"
                      aria-label={`Replace ${d.name} with a new version`}
                      onClick={() => onReplace(d)}
                    >
                      <Icon name="refresh" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    title={d.status === 'failed' ? 'Remove' : 'Delete'}
                    aria-label={`${d.status === 'failed' ? 'Remove' : 'Delete'} ${d.name}`}
                    onClick={() => onDelete(d)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              )}
            </div>
            {d.status === 'processing' && d.progressPct !== null && (
              <div
                className="progress"
                role="progressbar"
                aria-valuenow={d.progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Processing ${d.name}`}
              >
                <i style={{ width: `${d.progressPct}%` }} />
              </div>
            )}
            {d.status === 'ready' && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Badge tone="good" dot>
                  Ready
                </Badge>
                {d.version > 1 && <Badge tone="v">v{d.version}</Badge>}
                {!!d.tables && <Badge>Tables detected · {d.tables}</Badge>}
                {!!d.injection && (
                  <Badge tone="warn" icon="alert">
                    Instruction-like text found
                  </Badge>
                )}
              </div>
            )}
            {d.status === 'ready' && pagesWarning(d.emptyPages ?? [], d.lowConfidencePages ?? []) && (
              <div className="doc-note" style={{ color: 'var(--warn)' }}>
                <Icon name="alert" style={{ marginTop: 2 }} />
                <span>{pagesWarning(d.emptyPages ?? [], d.lowConfidencePages ?? [])}</span>
              </div>
            )}
            {d.updating && (
              <>
                <div className="doc-note" style={{ color: 'var(--violet)' }}>
                  <Icon name="refresh" style={{ marginTop: 2 }} />
                  <span>
                    Updating to v{d.updating.version}
                    {d.updating.label ? ` · ${d.updating.label}` : ''}
                  </span>
                </div>
                {d.updating.pct !== null && (
                  <div
                    className="progress"
                    role="progressbar"
                    aria-valuenow={d.updating.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`Updating ${d.name}`}
                  >
                    <i style={{ width: `${d.updating.pct}%` }} />
                  </div>
                )}
              </>
            )}
            {d.failedUpdate && (
              <div className="doc-note" style={{ color: 'var(--warn)' }}>
                <Icon name="alert" style={{ marginTop: 2 }} />
                <span>
                  v{d.failedUpdate.version} couldn&apos;t be processed: {d.failedUpdate.error} v{d.version} is
                  still current.
                </span>
              </div>
            )}
          </SpotCard>
        ))}
      </div>

      <div className="user">
        <div className="avatar" aria-hidden="true">
          {initialsFromEmail(user.email)}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="truncate" style={{ fontWeight: 600, fontSize: 13 }} title={user.email}>
            {displayNameFromEmail(user.email)}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>Private workspace</div>
        </div>
        <ThemeToggle />
        <button
          type="button"
          className="icon-btn"
          title="Log out"
          aria-label="Log out"
          onClick={logout}
          disabled={loggingOut}
        >
          <Icon name="logout" />
        </button>
      </div>
    </aside>
  );
}
