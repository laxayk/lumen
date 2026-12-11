'use client';
import type { ReplaceRequest, Toast } from '@/lib/use-library';
import { relativeTime, type LibDoc } from '@/lib/library-model';
import { Dialog } from '../Dialog';
import { Icon, type IconName } from '../Icon';

function Header({
  icon,
  tone,
  title,
  sub
}: {
  icon: IconName;
  tone: 'violet' | 'bad';
  title: string;
  sub: string;
}) {
  const style =
    tone === 'violet'
      ? {
          background: 'rgba(177,140,255,.15)',
          color: 'var(--violet)',
          border: '1px solid rgba(177,140,255,.4)'
        }
      : {
          background: 'rgba(255,122,138,.12)',
          color: 'var(--bad)',
          border: '1px solid rgba(255,122,138,.4)'
        };
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
      <div className="avatar" style={style} aria-hidden="true">
        <Icon name={icon} />
      </div>
      <div style={{ minWidth: 0 }}>
        <h3 style={{ overflowWrap: 'anywhere' }}>{title}</h3>
        <div style={{ color: 'var(--muted)', fontSize: 12.5 }}>{sub}</div>
      </div>
    </div>
  );
}

export function ReplaceDialog({
  req,
  busy,
  onConfirm,
  onCancel
}: {
  req: ReplaceRequest;
  busy: boolean;
  onConfirm: (mode: 'replace' | 'keepBoth') => void;
  onCancel: () => void;
}) {
  const { existing, file, canKeepBoth } = req;
  const next = existing.version + 1;
  return (
    <Dialog title={`Replace ${existing.name}?`} onClose={onCancel}>
      <Header
        icon="refresh"
        tone="violet"
        title={`Replace ${existing.name}?`}
        sub={
          canKeepBoth
            ? 'You already have a document with this name.'
            : 'Upload a new version of this document.'
        }
      />
      <div className="vs">
        <div className="card old">
          <b>Current · v{existing.version}</b>
          {existing.pages ? `${existing.pages} pages · ` : ''}uploaded {relativeTime(existing.createdAt)}
          <br />
          <span style={{ color: 'var(--bad)' }}>Will be deleted</span>
        </div>
        <div style={{ textAlign: 'center', color: 'var(--faint)' }}>
          <Icon name="chevron" />
        </div>
        <div className="card new">
          <b>New · v{next}</b>
          <span style={{ overflowWrap: 'anywhere' }}>{file.name}</span> ·{' '}
          {(file.size / 1024 / 1024).toFixed(1)} MB
          <br />
          <span style={{ color: 'var(--good)' }}>Becomes the only version</span>
        </div>
      </div>
      <div className="checklist">
        <div>
          <Icon name="x" />v{existing.version}&apos;s text, search index and file are removed once v{next} is
          ready
        </div>
        <div style={{ color: 'var(--text2)' }}>
          <Icon name="check" style={{ color: 'var(--good)' }} />
          Answers will come only from v{next}
        </div>
        <div style={{ color: 'var(--text2)' }}>
          <Icon name="info" style={{ color: 'var(--cool)' }} />
          If v{next} fails to process, v{existing.version} stays current and unchanged
        </div>
      </div>
      <div className="actions">
        {canKeepBoth && (
          <button type="button" className="btn" disabled={busy} onClick={() => onConfirm('keepBoth')}>
            Keep both separately
          </button>
        )}
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => onConfirm('replace')}>
          {busy ? 'Uploading…' : `Replace with v${next}`}
        </button>
      </div>
    </Dialog>
  );
}

export function DeleteDialog({
  doc,
  busy,
  onConfirm,
  onCancel
}: {
  doc: LibDoc;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const failedOnly = doc.status === 'failed';
  return (
    <Dialog title={`Delete ${doc.name}?`} onClose={onCancel} initialFocus="first">
      <Header icon="trash" tone="bad" title={`Delete ${doc.name}?`} sub="This can't be undone." />
      <div className="checklist">
        {(failedOnly
          ? ['The uploaded file', 'Anything partly processed']
          : [
              ...(doc.version > 1 ? [`Every version of this document (v1 to v${doc.version})`] : []),
              'The original file',
              'All indexed text and search data',
              'Its summary and suggested questions',
              'Source quotes in your chats',
              'Chat answers that relied on it (replaced with “source deleted”)'
            ]
        ).map((t) => (
          <div key={t}>
            <Icon name="x" />
            {t}
          </div>
        ))}
      </div>
      <div className="actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={onConfirm}>
          <Icon name="trash" />
          {busy ? 'Deleting…' : 'Delete everything'}
        </button>
      </div>
    </Dialog>
  );
}

export function ToastView({ toast, onDismiss }: { toast: Toast | null; onDismiss: () => void }) {
  if (!toast) return null;
  const tone = toast.kind === 'error' ? 'bad' : toast.kind === 'info' ? 'cool' : 'good';
  return (
    <div
      className="toast"
      role={toast.kind === 'error' ? 'alert' : 'status'}
      style={{ borderColor: `color-mix(in srgb, var(--${tone}) 40%, transparent)` }}
    >
      <Icon
        name={toast.kind === 'ok' ? 'check' : toast.kind === 'error' ? 'alert' : 'info'}
        style={{ color: `var(--${tone})` }}
      />
      <span>{toast.text}</span>
      <button
        type="button"
        className="icon-btn"
        style={{ width: 24, height: 24, fontSize: 14 }}
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

export function DropVeil() {
  return (
    <div className="dragveil" aria-hidden="true">
      <div className="inner">
        <div className="big">
          <Icon name="upload" />
        </div>
        <div style={{ fontSize: 22, fontWeight: 600, letterSpacing: '-.02em' }}>
          Drop to add to your library
        </div>
        <div style={{ color: 'var(--muted)' }}>PDF, DOCX, TXT or MD · up to 10 MB each</div>
      </div>
    </div>
  );
}
