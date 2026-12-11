'use client';
import type { Conversation, Message } from '@lumen/shared';
import { useRouter } from 'next/navigation';
import type { ChatError } from '@/lib/use-chat';
import type { MockDoc } from '@/lib/mock/workspace';
import { setPanel, togglePanel } from '@/lib/panel-store';
import { Composer } from '../chat/Composer';
import { ScopeMenu } from '../chat/ScopeMenu';
import { Thread, type Lit } from '../chat/Thread';
import { Icon } from '../Icon';
import { useHtmlAttr } from '../useHtmlAttr';
import { Badge } from '../ui';

export type ChatView = {
  conversation: Conversation | null;
  messages: Message[];
  pending: string | null;
  error: ChatError | null;
  scope: string[] | null;
  loading: boolean;
};

export function Center({
  docs,
  chat,
  lit,
  suggestions,
  onScope,
  onSend,
  onRetry,
  onCite,
  onShowSearched,
  onSearchOnly,
  onToggleSidebar,
  sidebarOpen
}: {
  docs: MockDoc[];
  chat: ChatView;
  lit: Lit;
  /** Suggested questions for the single scoped document (from its summary), if any. */
  suggestions: string[];
  onScope: (s: string[] | null) => void;
  onSend: (text: string) => void;
  onRetry: () => void;
  onCite: (messageId: string, n: number) => void;
  onShowSearched: (messageId: string) => void;
  onSearchOnly: (documentName: string) => void;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
}) {
  const panel = useHtmlAttr<'open' | 'collapsed'>('data-panel', 'open');
  const router = useRouter();
  const hasDocs = docs.length > 0;
  const ready = docs.filter((d) => d.status === 'ready');
  const scoped =
    chat.scope && chat.scope.length === 1 ? docs.find((d) => d.id === chat.scope?.[0]) : undefined;
  const scopeNames = (chat.scope ? docs.filter((d) => chat.scope?.includes(d.id)) : ready).map((d) => d.name);
  const busy = chat.pending !== null;
  const empty = chat.messages.length === 0 && !busy && !chat.error;

  const stages = [
    'Searching your documents…',
    scopeNames.length === 1 ? `Reading ${scopeNames[0]}…` : 'Reading the closest passages…',
    'Checking quotes…'
  ];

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
        <h1 className="truncate" style={{ maxWidth: 260 }}>
          {chat.conversation?.title ?? 'New chat'}
        </h1>
        <ScopeMenu variant="chip" scope={chat.scope} docs={docs} onChange={onScope} disabled={busy} />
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

      {!empty ? (
        <Thread
          messages={chat.messages}
          pending={chat.pending}
          error={chat.error}
          stages={stages}
          lit={lit}
          scopeNames={`Searched: ${scopeNames.join(', ')}`}
          onCite={onCite}
          onAsk={onSend}
          onShowSearched={onShowSearched}
          onSearchOnly={onSearchOnly}
          onRetry={onRetry}
        />
      ) : hasDocs ? (
        <div className="empty">
          <div>
            <div className="orb-wrap">
              <div className="orb" />
            </div>
            <h2>{scoped ? `Ask about ${scoped.name}` : 'Ask your documents'}</h2>
            <p>
              {scoped
                ? `Lumen will answer only from ${scoped.name} and show the passage behind each answer.`
                : 'Lumen answers only from your documents and shows the passage behind each answer.'}
            </p>
            {suggestions.length > 0 && (
              <div className="sugg" style={{ justifyContent: 'center' }}>
                {suggestions.slice(0, 3).map((q) => (
                  <button key={q} type="button" onClick={() => onSend(q)}>
                    {q}
                  </button>
                ))}
              </div>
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
              {/* Upload arrives with the library ticket; the sample button loads the mock layer. */}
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

      <Composer
        enabled={hasDocs}
        busy={busy}
        placeholder={
          !hasDocs
            ? 'Add a document to start asking…'
            : scoped
              ? `Ask about ${scoped.name}…`
              : 'Ask anything about your documents…'
        }
        scope={chat.scope}
        docs={docs}
        onScope={onScope}
        onSend={onSend}
      />
    </main>
  );
}
