'use client';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { User } from '@/lib/api';
import { MOCK_DOCS, MOCK_SOURCES, MOCK_THREAD } from '@/lib/mock/workspace';
import { getPanel, setPanel } from '@/lib/panel-store';
import { Center } from './Center';
import { Sidebar } from './Sidebar';
import { SourcesPanel } from './SourcesPanel';

function isTyping(t: EventTarget | null) {
  const el = t as HTMLElement | null;
  return !!el && (/^(input|textarea|select)$/i.test(el.tagName) || el.isContentEditable);
}

export function AppShell({ user }: { user: User }) {
  // MOCK LAYER: ?demo=1 swaps the empty workspace for sample data (see lib/mock/workspace.ts).
  const demo = useSearchParams().get('demo') === '1';
  const docs = demo ? MOCK_DOCS : [];
  const sources = demo ? MOCK_SOURCES : [];

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeDocId, setActiveDocId] = useState<string | null>(demo ? 'd1' : null);
  const [litId, setLitId] = useState<string | null>(null);

  // A citation reopens the panel (if collapsed) and lights its passage.
  const light = useCallback((id: string) => {
    if (getPanel() === 'collapsed') setPanel('open');
    setLitId(id);
  }, []);

  useEffect(() => {
    if (!litId) return;
    document.querySelector(`[data-source-id="${litId}"]`)?.scrollIntoView({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
  }, [litId]);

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

  return (
    <div className="app" data-sidebar={sidebarOpen ? 'open' : 'closed'}>
      <Sidebar user={user} docs={docs} activeDocId={activeDocId} onSelectDoc={setActiveDocId} />
      <Center
        demo={demo}
        title={demo ? 'Employment terms' : 'New chat'}
        readyCount={docs.filter((d) => d.status === 'ready').length}
        thread={demo ? MOCK_THREAD : []}
        litId={litId}
        onCite={light}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />
      <SourcesPanel demo={demo} sources={sources} litId={litId} onLight={light} />
    </div>
  );
}
