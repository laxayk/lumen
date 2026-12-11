'use client';
import { MAX_QUESTION_LENGTH } from '@lumen/shared';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { MockDoc } from '@/lib/mock/workspace';
import { Icon } from '../Icon';
import { ScopeMenu } from './ScopeMenu';

export function Composer({
  enabled,
  busy,
  placeholder,
  scope,
  docs,
  onScope,
  onSend
}: {
  enabled: boolean;
  busy: boolean;
  placeholder: string;
  scope: string[] | null;
  docs: MockDoc[];
  onScope: (s: string[] | null) => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  const wasBusy = useRef(false);

  // grow with content (up to ~6 lines)
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '32px';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [text]);

  // give focus back after an answer arrives
  useEffect(() => {
    if (wasBusy.current && !busy) ta.current?.focus();
    wasBusy.current = busy;
  }, [busy]);

  const submit = () => {
    const v = text.trim();
    if (!v || busy || !enabled) return;
    onSend(v);
    setText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="composer-wrap">
      <div className="composer">
        <label htmlFor="composer-input" className="sr-only-label">
          Ask a question about your documents
        </label>
        <textarea
          id="composer-input"
          ref={ta}
          rows={1}
          maxLength={MAX_QUESTION_LENGTH}
          placeholder={placeholder}
          value={text}
          disabled={!enabled || busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <ScopeMenu variant="ghost" scope={scope} docs={docs} onChange={onScope} disabled={!enabled || busy} />
        <button
          type="button"
          className="send"
          aria-label="Send"
          disabled={!enabled || busy || !text.trim()}
          onClick={submit}
        >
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
  );
}
