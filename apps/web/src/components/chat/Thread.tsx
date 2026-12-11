'use client';
import type { Message } from '@lumen/shared';
import { useEffect, useRef, useState } from 'react';
import type { ChatError } from '@/lib/use-chat';
import { Icon } from '../Icon';
import { Badge } from '../ui';
import { MessageBody } from './MessageBody';

const REFUSAL_TITLES = {
  no_relevant_passages: "I couldn't find this in your documents",
  unverified_citations: "I couldn't verify an answer against your documents",
  model_declined: "I can't answer this from your documents"
} as const;

export type Lit = { messageId: string; n: number } | null;

function sourcesSummary(m: Message) {
  const docs = [
    ...new Set(m.citations.map((c) => `${c.documentName}${c.version > 1 ? ` v${c.version}` : ''}`))
  ];
  const n = m.citations.length;
  return `${n} source${n === 1 ? '' : 's'} · ${docs.join(', ')}`;
}

function AnswerCard({
  m,
  lit,
  onCite
}: {
  m: Message;
  lit: Lit;
  onCite: (messageId: string, n: number) => void;
}) {
  return (
    <article className="answer" aria-label="Grounded answer">
      <div className="head">
        <span className="dot" />
        GROUNDED ANSWER
      </div>
      <MessageBody
        content={m.content}
        citations={m.citations}
        litN={lit?.messageId === m.id ? lit.n : null}
        onCite={(n) => onCite(m.id, n)}
      />
      {m.caveat && (
        <div className="caveat" role="note">
          <Icon name="info" />
          <span>{m.caveat}</span>
        </div>
      )}
      <div className="foot">
        <Badge tone="good" icon="shield">
          Quotes verified
        </Badge>
        {m.citations.length > 0 && <span>{sourcesSummary(m)}</span>}
        {m.degraded && <span title="Written without the main model">Quick mode</span>}
      </div>
    </article>
  );
}

function RefusalCard({
  m,
  scopeNames,
  onAsk,
  onShowSearched,
  onSearchOnly
}: {
  m: Message;
  scopeNames: string;
  onAsk: (q: string) => void;
  onShowSearched: (messageId: string) => void;
  onSearchOnly: (documentName: string) => void;
}) {
  const closest = m.refusal?.closest ?? [];
  const docNames = [...new Set(closest.map((c) => c.documentName))];
  const sections = [...new Set(closest.flatMap((c) => (c.section ? [c.section] : [])))].slice(0, 1);
  return (
    <article className="refusal" aria-label="Not found in your documents">
      <div className="head">
        <Icon name="moon" />
        {REFUSAL_TITLES[m.refusal?.reason ?? 'no_relevant_passages']}
      </div>
      <p>{m.content}</p>
      <div className="sugg">
        {sections.map((s) => (
          <button key={s} type="button" onClick={() => onAsk(`What does "${s}" say?`)}>
            Ask about {s}
          </button>
        ))}
        {docNames.slice(0, 1).map((d) => (
          <button key={d} type="button" onClick={() => onSearchOnly(d)}>
            Search only {d}
          </button>
        ))}
        {closest.length > 0 && (
          <button type="button" onClick={() => onShowSearched(m.id)}>
            Show what I searched
          </button>
        )}
      </div>
      <span className="sr-only-label">{scopeNames}</span>
    </article>
  );
}

function RemovedCard({ m }: { m: Message }) {
  return (
    <article className="refusal removed" aria-label="Answer removed">
      <div className="head">
        <Icon name="trash" />
        Source removed
      </div>
      <p style={{ marginBottom: 0 }}>{m.content}</p>
    </article>
  );
}

function Thinking({ stages }: { stages: string[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((v) => Math.min(v + 1, stages.length - 1)), 1500);
    return () => clearInterval(t);
  }, [stages.length]);
  return (
    <div className="thinking" role="status" aria-live="polite">
      <div className="orb" />
      <span>{stages[i]}</span>
    </div>
  );
}

function ErrorCard({ error, onRetry }: { error: ChatError; onRetry: () => void }) {
  const limited = error.retryAfterSeconds !== undefined;
  const [left, setLeft] = useState(error.retryAfterSeconds ?? 0);
  useEffect(() => {
    if (!limited) return;
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [limited]);
  const notConfigured = error.kind === 'not_configured';
  const changed = error.kind === 'documents_changed';
  return (
    <article
      className="refusal error"
      role="alert"
      aria-label={
        limited
          ? 'Rate limited'
          : notConfigured
            ? 'Answers unavailable'
            : changed
              ? 'Documents changed'
              : 'Error'
      }
    >
      <div className="head">
        <Icon name="alert" />
        {limited
          ? 'Lumen is busy right now'
          : notConfigured
            ? "Answers aren't switched on yet"
            : changed
              ? 'Your documents changed'
              : 'Something went wrong'}
      </div>
      <p>
        {notConfigured
          ? 'This server has no language-model key configured, so it can search your documents but cannot write answers yet. Nothing was saved from this question.'
          : error.message}
        {limited &&
          (left > 0 ? ` Try again in ${left} second${left === 1 ? '' : 's'}.` : ' You can try again now.')}
      </p>
      <div className="sugg">
        <button type="button" onClick={onRetry} disabled={limited && left > 0}>
          <Icon name="refresh" /> {changed ? 'Ask again' : 'Try again'}
        </button>
      </div>
    </article>
  );
}

export function Thread({
  messages,
  pending,
  error,
  stages,
  lit,
  scopeNames,
  onCite,
  onAsk,
  onShowSearched,
  onSearchOnly,
  onRetry
}: {
  messages: Message[];
  pending: string | null;
  error: ChatError | null;
  stages: string[];
  lit: Lit;
  scopeNames: string;
  onCite: (messageId: string, n: number) => void;
  onAsk: (q: string) => void;
  onShowSearched: (messageId: string) => void;
  onSearchOnly: (documentName: string) => void;
  onRetry: () => void;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    bottom.current?.scrollIntoView({ block: 'end', behavior: reduce ? 'auto' : 'smooth' });
  }, [messages.length, pending, error]);

  const shownQuestion = pending ?? error?.content ?? null;
  return (
    <div className="chat">
      <div className="thread" role="log" aria-live="polite" aria-label="Conversation">
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="msg-user">
              {m.content}
            </div>
          ) : m.status === 'refused' ? (
            <RefusalCard
              key={m.id}
              m={m}
              scopeNames={scopeNames}
              onAsk={onAsk}
              onShowSearched={onShowSearched}
              onSearchOnly={onSearchOnly}
            />
          ) : m.status === 'removed' ? (
            <RemovedCard key={m.id} m={m} />
          ) : (
            <AnswerCard key={m.id} m={m} lit={lit} onCite={onCite} />
          )
        )}
        {shownQuestion !== null && <div className="msg-user">{shownQuestion}</div>}
        {pending !== null && <Thinking stages={stages} />}
        {error && <ErrorCard key={error.content + error.message} error={error} onRetry={onRetry} />}
        <div ref={bottom} />
      </div>
    </div>
  );
}
