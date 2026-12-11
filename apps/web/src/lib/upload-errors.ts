import { DOCUMENT_EXTENSIONS, DOCUMENT_MAX_BYTES } from '@lumen/shared';
import { ApiError } from './api';

export type UploadFailure =
  | { kind: 'message'; message: string }
  /** Same name, different content: offer Replace / Keep both. */
  | { kind: 'replace_required'; documentId: string }
  /** Exact same file already uploaded. */
  | { kind: 'duplicate'; documentId: string; message: string };

const MB = 1024 * 1024;

/** Quick checks before any network call. Returns a friendly message or null. */
export function precheckFile(file: { name: string; size: number }): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) {
    return `"${file.name}" isn't a supported type. Upload a PDF, DOCX, TXT or MD file.`;
  }
  if (file.size > DOCUMENT_MAX_BYTES) {
    return `"${file.name}" is ${(file.size / MB).toFixed(1)} MB. The limit is 10 MB per file.`;
  }
  if (file.size === 0) return `"${file.name}" is empty.`;
  return null;
}

/** Maps API errors from upload / replace / delete to friendly text (and the two special flows). */
export function mapUploadError(err: unknown, fileName: string): UploadFailure {
  if (!(err instanceof ApiError))
    return { kind: 'message', message: 'Something went wrong. Please try again.' };
  const documentId = err.documentId;
  switch (true) {
    case err.status === 409 && err.code === 'replace_required' && !!documentId:
      return { kind: 'replace_required', documentId: documentId as string };
    case err.status === 409 && err.code === 'duplicate':
      return {
        kind: 'duplicate',
        documentId: documentId ?? '',
        message: `"${fileName}" is already in your library.`
      };
    case err.status === 409 && err.code === 'replace_in_progress':
      return {
        kind: 'message',
        message: 'A new version of this document is still processing. Wait for it to finish.'
      };
    case err.status === 413 && err.code === 'quota_exceeded':
      return { kind: 'message', message: err.message };
    case err.status === 503 && err.code === 'service_busy': {
      const wait = err.retryAfterSeconds
        ? ` Try again in ${err.retryAfterSeconds} seconds.`
        : ' Try again in a moment.';
      return { kind: 'message', message: `${err.message}${/[.!?]$/.test(err.message) ? '' : '.'}${wait}` };
    }
    case err.status === 413:
      return { kind: 'message', message: `"${fileName}" is larger than the 10 MB limit.` };
    case err.status === 415:
      return { kind: 'message', message: err.message };
    case err.status === 429: {
      const wait = err.retryAfterSeconds
        ? ` Try again in ${err.retryAfterSeconds} seconds.`
        : ' Try again in a minute.';
      return { kind: 'message', message: `You're uploading too fast.${wait}` };
    }
    case err.status === 0:
      return { kind: 'message', message: 'Could not reach the server. Check your connection and try again.' };
    default:
      return { kind: 'message', message: err.message || 'Something went wrong. Please try again.' };
  }
}
