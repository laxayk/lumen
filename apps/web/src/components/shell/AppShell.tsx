'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@/lib/api';
import { useLibrary } from '@/lib/use-library';
import { DeleteDialog, ReplaceDialog, ToastView } from '../library/Dialogs';
import { getPanel, setPanel } from '@/lib/panel-store';
import { useChat } from '@/lib/use-chat';
import { useSummary } from '@/lib/use-summary';
import type { LibDoc } from '@/lib/library-model';
import type { Lit } from '../chat/Thread';
import { Icon } from '../Icon';
import { Center } from './Center';
import { DemoBadge } from './DemoBadge';
import { Sidebar } from './Sidebar';
import { SourcesPanel, type PanelTab } from './SourcesPanel';

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (/^(input|textarea|select)$/i.test(el.tagName) || el.isContentEditable);
}

export function AppShell({ user }: { user: User }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const library = useLibrary();
  const docs = library.items;
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<LibDoc | null>(null);
  const [dragging, setDragging] = useState(false);
  const [mtab, setMtab] = useState<'chat' | 'library' | 'sources'>('chat'); // phones: which pane is showing

  const paramsRef = useRef(params);
  paramsRef.current = params;
  const onActiveChange = useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(paramsRef.current.toString());
      if (id) next.set('c', id);
      else next.delete('c');
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname]
  );

  const chat = useChat({ initialConversationId: params.get('c'), onActiveChange });
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>('sources');
  const [lit, setLit] = useState<Lit>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const summary = useSummary(activeDocId);

  // a new answer (or another conversation) resets what the panel is focused on
  const lastId = chat.messages[chat.messages.length - 1]?.id ?? null;
  useEffect(() => {
    setLit(null);
    setFocusId(null);
  }, [lastId, chat.activeId]);

  const panelMessage = useMemo(() => {
    const byId = chat.messages.find((m) => m.id === (lit?.messageId ?? focusId));
    if (byId) return byId;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m && m.role === 'assistant' && (m.citations.length > 0 || m.refusal || m.status === 'removed'))
        return m;
    }
    return null;
  }, [chat.messages, lit, focusId]);

  const openSources = useCallback(() => {
    setTab('sources');
    setMtab('sources');
    if (getPanel() === 'collapsed') setPanel('open');
  }, []);

  // A citation reopens the panel (if collapsed) and lights its passage.
  const onCite = useCallback(
    (messageId: string, n: number) => {
      setLit({ messageId, n });
      setFocusId(messageId);
      openSources();
    },
    [openSources]
  );

  useEffect(() => {
    if (!lit) return;
    document.querySelector(`[data-source-n="${lit.n}"]`)?.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
  }, [lit]);

  // Page-wide drag and drop: the veil shows while files are dragged anywhere over the window.
  const dialogOpen = library.replaceReq !== null || library.deleteReq !== null;
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      if (!dialogOpen) setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (!dialogOpen) void library.addFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [dialogOpen, library]);

  // Scope and selection only ever point at documents that still exist (ids change when a version is replaced).
  const idsKey = docs.map((d) => d.id).join(',');
  useEffect(() => {
    if (!library.loaded) return;
    const ids = new Set(docs.map((d) => d.id));
    if (activeDocId && !ids.has(activeDocId)) setActiveDocId(null);
    if (chat.scope) {
      const kept = chat.scope.filter((id) => ids.has(id));
      if (kept.length !== chat.scope.length) chat.setScope(kept.length ? kept : null);
    }
  }, [idsKey, library.loaded]);

  // A document disappeared (deleted, or an old version superseded): answers built on it were cleared server-side.
  const knownIds = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!library.loaded) return;
    const now = new Set(docs.map((d) => d.id));
    const before = knownIds.current;
    knownIds.current = now;
    if (before && [...before].some((id) => !now.has(id))) void chat.resync();
  }, [idsKey, library.loaded]);

  // Cmd/Ctrl+K starts a new chat (the hint on the "New chat" button).
  const newChatRef = useRef(() => {});
  newChatRef.current = () => {
    setMtab('chat');
    chat.newChat();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      newChatRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // `]` toggles the right panel (not while typing, not with modifiers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ']' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      setPanel(getPanel() === 'open' ? 'collapsed' : 'open');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectDoc = (id: string) => {
    setMtab('chat');
    if (activeDocId === id) {
      setActiveDocId(null);
      chat.setScope(null);
    } else {
      setActiveDocId(id);
      chat.setScope([id]);
    }
  };
  const onScope = (s: string[] | null) => {
    chat.setScope(s);
    setActiveDocId(s && s.length === 1 ? (s[0] ?? null) : null);
  };
  const askScoped = (q: string, docId: string) => {
    setActiveDocId(docId);
    openSources();
    void chat.send(q, [docId]);
  };
  const searchOnly = (documentName: string) => {
    const doc = docs.find((d) => d.name === documentName);
    if (!doc) return;
    const lastQuestion = [...chat.messages].reverse().find((m) => m.role === 'user')?.content;
    setActiveDocId(doc.id);
    if (lastQuestion) void chat.send(lastQuestion, [doc.id]);
    else onScope([doc.id]);
  };

  const conversation = chat.conversations.find((c) => c.id === chat.activeId) ?? null;
  const suggestions =
    chat.scope?.length === 1 &&
    summary.state.phase === 'done' &&
    summary.state.summary.documentId === chat.scope[0]
      ? summary.state.summary.suggestedQuestions
      : [];

  return (
    <div className="app" data-sidebar={sidebarOpen ? 'open' : 'closed'} data-mtab={mtab}>
      <DemoBadge />
      <Sidebar
        user={user}
        docs={docs}
        loaded={library.loaded}
        activeDocId={activeDocId}
        onSelectDoc={selectDoc}
        conversations={chat.conversations}
        activeConversationId={chat.activeId}
        onOpenConversation={(id) => {
          setMtab('chat');
          void chat.open(id);
        }}
        onDeleteConversation={(id) => void chat.remove(id)}
        onNewChat={() => {
          setMtab('chat');
          chat.newChat();
        }}
        onPickFiles={() => fileInput.current?.click()}
        onReplace={(d) => {
          replaceTarget.current = d;
          replaceInput.current?.click();
        }}
        onDelete={library.askDelete}
      />
      <Center
        docs={docs}
        chat={{
          conversation,
          messages: chat.messages,
          pending: chat.pending,
          error: chat.error,
          scope: chat.scope,
          loading: chat.loading
        }}
        lit={lit}
        suggestions={suggestions}
        onScope={onScope}
        onSend={(t) => void chat.send(t)}
        onRetry={chat.retry}
        onCite={onCite}
        onShowSearched={(id) => {
          setLit(null);
          setFocusId(id);
          openSources();
        }}
        onSearchOnly={searchOnly}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onPickFiles={() => fileInput.current?.click()}
        veil={dragging}
      />
      <SourcesPanel
        tab={tab}
        onTab={setTab}
        message={panelMessage}
        litN={lit?.n ?? null}
        onLight={(n) => panelMessage && setLit({ messageId: panelMessage.id, n })}
        summaryDocId={activeDocId}
        summary={summary.state}
        retrying={summary.retrying}
        onRetrySummary={() => void summary.retry()}
        onAsk={askScoped}
      />
      <nav className="tabbar" aria-label="Sections">
        {(
          [
            ['chat', 'Chat', 'msg'],
            ['library', 'Library', 'layers'],
            ['sources', 'Sources', 'quote']
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            aria-current={mtab === id ? 'page' : undefined}
            onClick={() => setMtab(id)}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </nav>
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept=".pdf,.docx,.txt,.md"
        aria-label="Choose documents to upload"
        data-testid="file-input"
        onChange={(e) => {
          void library.addFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <input
        ref={replaceInput}
        type="file"
        hidden
        accept=".pdf,.docx,.txt,.md"
        aria-label="Choose the new version"
        data-testid="replace-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && replaceTarget.current) library.askReplace(replaceTarget.current, file);
          e.target.value = '';
        }}
      />
      {library.replaceReq && (
        <ReplaceDialog
          req={library.replaceReq}
          busy={library.dialogBusy}
          onConfirm={(mode) => void library.confirmReplace(mode)}
          onCancel={library.cancelReplace}
        />
      )}
      {library.deleteReq && (
        <DeleteDialog
          doc={library.deleteReq}
          busy={library.dialogBusy}
          onConfirm={() => void library.confirmDelete()}
          onCancel={library.cancelDelete}
        />
      )}
      <ToastView toast={library.toast} onDismiss={library.dismissToast} />
    </div>
  );
}
