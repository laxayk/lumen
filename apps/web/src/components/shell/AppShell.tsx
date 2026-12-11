'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@/lib/api';
import { MOCK_DOCS } from '@/lib/mock/workspace';
import { getPanel, setPanel } from '@/lib/panel-store';
import { useChat } from '@/lib/use-chat';
import { useSummary } from '@/lib/use-summary';
import type { Lit } from '../chat/Thread';
import { Center } from './Center';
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
  // MOCK LAYER: ?demo=1 supplies the sample library (see lib/mock/workspace.ts) until the library ticket.
  const demo = params.get('demo') === '1';
  const docs = useMemo(() => (demo ? MOCK_DOCS : []), [demo]);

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
    <div className="app" data-sidebar={sidebarOpen ? 'open' : 'closed'}>
      <Sidebar
        user={user}
        docs={docs}
        activeDocId={activeDocId}
        onSelectDoc={selectDoc}
        conversations={chat.conversations}
        activeConversationId={chat.activeId}
        onOpenConversation={(id) => void chat.open(id)}
        onDeleteConversation={(id) => void chat.remove(id)}
        onNewChat={chat.newChat}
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
    </div>
  );
}
