'use client';
import { useEffect, useId, useRef, useState } from 'react';
import type { MockDoc } from '@/lib/mock/workspace';
import { Icon } from '../Icon';

export function scopeLabel(scope: string[] | null, docs: MockDoc[], readyCount: number): string {
  if (docs.length === 0) return 'No documents yet';
  if (scope === null) return `All documents · ${readyCount} ready`;
  if (scope.length === 1) return docs.find((d) => d.id === scope[0])?.name ?? '1 document';
  return `${scope.length} documents`;
}

/** Scope selector: ask across all documents, or pick some. Used in the topbar (chip) and the composer (ghost). */
export function ScopeMenu({
  variant,
  scope,
  docs,
  onChange,
  disabled
}: {
  variant: 'chip' | 'ghost';
  scope: string[] | null;
  docs: MockDoc[];
  onChange: (scope: string[] | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const menuId = useId();
  const ready = docs.filter((d) => d.status === 'ready');

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // From "All documents", picking a document narrows to just that one; afterwards each click toggles it.
  const toggleDoc = (id: string) => {
    if (scope === null) return onChange([id]);
    const next = scope.includes(id) ? scope.filter((x) => x !== id) : [...scope, id];
    onChange(next.length === 0 || next.length === ready.length ? null : next);
  };

  const text =
    variant === 'ghost'
      ? scope === null
        ? 'All documents'
        : scope.length === 1
          ? 'One document'
          : `${scope.length} documents`
      : scopeLabel(scope, docs, ready.length);

  return (
    <span ref={root} style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        type="button"
        className={variant === 'chip' ? 'scope' : 'btn ghost sm'}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={variant === 'chip' ? `Search scope: ${text}` : `Search scope: ${text}`}
        disabled={disabled || ready.length === 0}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="layers" style={variant === 'chip' ? { color: 'var(--violet)' } : undefined} />
        {text}
        {variant === 'chip' && <Icon name="down" style={{ color: 'var(--faint)' }} />}
      </button>
      {open && (
        <div
          id={menuId}
          className="popover"
          role="group"
          aria-label="Choose what to search"
          style={variant === 'chip' ? { top: 34, left: 0 } : { bottom: 38, right: 0 }}
        >
          <button type="button" role="checkbox" aria-checked={scope === null} onClick={() => onChange(null)}>
            <span className="check">{scope === null && <Icon name="check" />}</span>
            All documents
          </button>
          {ready.map((d) => {
            const on = scope === null || scope.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                role="checkbox"
                aria-checked={scope !== null && on}
                onClick={() => toggleDoc(d.id)}
              >
                <span className="check">{scope !== null && on && <Icon name="check" />}</span>
                <span className="truncate">{d.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
