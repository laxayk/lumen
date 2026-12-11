'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Conversation } from '@lumen/shared';
import { authApi, type User } from '@/lib/api';
import type { MockDoc } from '@/lib/mock/workspace';
import { displayNameFromEmail, initialsFromEmail } from '@/lib/validation';
import { Icon } from '../Icon';
import { ThemeToggle } from '../ThemeToggle';
import { Brand } from '../Logo';
import { Badge, SpotCard } from '../ui';

export function Sidebar({
  user,
  docs,
  activeDocId,
  onSelectDoc,
  conversations,
  activeConversationId,
  onOpenConversation,
  onDeleteConversation,
  onNewChat
}: {
  user: User;
  docs: MockDoc[];
  activeDocId: string | null;
  onSelectDoc: (id: string) => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: () => void;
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

      {/* Upload is wired in a later ticket; this is the visual drop target only. */}
      <div className="dropzone" aria-disabled="true">
        <div className="orbmini">
          <Icon name="upload" />
        </div>
        <div>
          <b style={{ color: 'var(--text)', fontWeight: 600 }}>Drop files to add</b>
          <br />
          PDF, DOCX, TXT, MD · up to 10 MB
        </div>
      </div>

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
      <div className="doclist" role="list">
        {docs.map((d) => (
          <SpotCard
            key={d.id}
            role="listitem"
            className={`doc ${d.status}${d.id === activeDocId ? ' active' : ''}`}
          >
            <div className="row">
              <div className="ico">
                <Icon name={d.icon} />
              </div>
              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  className="name block max-w-full text-left"
                  onClick={() => onSelectDoc(d.id)}
                  aria-current={d.id === activeDocId ? 'true' : undefined}
                >
                  {d.name}
                </button>
                <div className="meta" style={d.status === 'failed' ? { color: 'var(--bad)' } : undefined}>
                  {d.meta}
                </div>
              </div>
              {(d.canReplace || d.status === 'failed') && (
                <div className="tools">
                  {d.canReplace && (
                    <button
                      type="button"
                      className="icon-btn"
                      title="Replace with new version"
                      aria-label={`Replace ${d.name} with a new version`}
                      disabled
                    >
                      <Icon name="refresh" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    title={d.status === 'failed' ? 'Remove' : 'Delete'}
                    aria-label={`Delete ${d.name}`}
                    disabled
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              )}
            </div>
            {d.progress !== undefined && (
              <div
                className="progress"
                role="progressbar"
                aria-valuenow={d.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Processing ${d.name}`}
              >
                <i style={{ width: `${d.progress}%` }} />
              </div>
            )}
            {d.badges.length > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {d.badges.map((b) => (
                  <Badge key={b.label} tone={b.tone} dot={b.dot} icon={b.icon}>
                    {b.label}
                  </Badge>
                ))}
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
