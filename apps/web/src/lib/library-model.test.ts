import type { DocumentDto } from '@lumen/shared';
import { describe, expect, it } from 'vitest';
import { docMeta, nextPollDelay, progressPct, relativeTime, toLibDocs } from './library-model';
import { mapUploadError, precheckFile } from './upload-errors';
import { ApiError } from './api';

const doc = (o: Partial<DocumentDto>): DocumentDto => ({
  id: 'x',
  name: 'a.pdf',
  version: 1,
  isCurrent: true,
  status: 'ready',
  error: null,
  mime: 'application/pdf',
  size: 1,
  pages: 3,
  summary: null,
  suggestedQuestions: null,
  createdAt: '2026-01-01T00:00:00Z',
  ...o
});

describe('toLibDocs', () => {
  it('collapses a replace in flight into one card with an updating note', () => {
    const items = toLibDocs([
      doc({ id: 'v2', version: 2 }),
      doc({
        id: 'v3',
        version: 3,
        isCurrent: false,
        status: 'processing',
        progress: { stage: 'embedding', page: 3, totalPages: 12, label: 'Embedding page 3 of 12' }
      })
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 'v2', version: 2, status: 'ready' });
    expect(items[0]?.updating).toMatchObject({ version: 3, label: 'Embedding page 3 of 12' });
  });
  it('reports a failed newer version without touching the current one', () => {
    const [item] = toLibDocs([
      doc({ id: 'v2', version: 2 }),
      doc({ id: 'v3', version: 3, isCurrent: false, status: 'failed', error: 'No text layer.' })
    ]);
    expect(item?.status).toBe('ready');
    expect(item?.failedUpdate).toEqual({ version: 3, error: 'No text layer.' });
  });
  it('shows a failed first upload as its own failed card', () => {
    const [item] = toLibDocs([
      doc({ status: 'failed', isCurrent: false, error: 'Scanned PDFs are not supported.' })
    ]);
    expect(item).toMatchObject({ status: 'failed', error: 'Scanned PDFs are not supported.' });
  });
});

describe('card facts and new upload errors', () => {
  it('takes tables and injection counts from the DTO', () => {
    const [item] = toLibDocs([doc({ tablesDetected: 3, injectionCount: 1 })]);
    expect(item).toMatchObject({ tables: 3, injection: 1 });
  });
  it('shows the quota message and a retry time for service_busy', () => {
    expect(
      mapUploadError(new ApiError(413, 'quota_exceeded', 'You have used your 200 MB of storage.'), 'a.pdf')
    ).toEqual({
      kind: 'message',
      message: 'You have used your 200 MB of storage.'
    });
    expect(mapUploadError(new ApiError(503, 'service_busy', 'Lumen is busy', 20), 'a.pdf')).toMatchObject({
      message: expect.stringContaining('Try again in 20 seconds')
    });
  });
});

describe('progress and polling', () => {
  it('maps pages to a percentage and falls back to stages', () => {
    expect(progressPct({ stage: 'embedding', page: 6, totalPages: 12, label: '' })).toBe(49);
    expect(progressPct({ stage: 'queued', page: null, totalPages: null, label: '' })).toBe(4);
    expect(progressPct(null)).toBeNull();
  });
  it('backs off to 5s and resets when something changed', () => {
    let d = 1000;
    const seen: number[] = [];
    for (let i = 0; i < 8; i++) seen.push((d = nextPollDelay(d, false)));
    expect(seen[0]).toBe(1500);
    expect(Math.max(...seen)).toBe(5000);
    expect(nextPollDelay(5000, true)).toBe(1000);
  });
});

describe('text helpers', () => {
  it('formats relative time', () => {
    const now = new Date('2026-01-10T12:00:00Z').getTime();
    expect(relativeTime('2026-01-10T10:00:00Z', now)).toBe('2 hours ago');
    expect(relativeTime('2026-01-09T10:00:00Z', now)).toBe('yesterday');
    expect(docMeta(toLibDocs([doc({ createdAt: '2026-01-10T10:00:00Z' })])[0]!, now)).toBe(
      '3 pages · 2 hours ago'
    );
  });
});

describe('upload errors', () => {
  it('prechecks type and size', () => {
    expect(precheckFile({ name: 'a.exe', size: 5 })).toMatch(/supported type/);
    expect(precheckFile({ name: 'a.pdf', size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
    expect(precheckFile({ name: 'a.PDF', size: 5 })).toBeNull();
  });
  it('maps API errors to friendly messages and flows', () => {
    expect(mapUploadError(new ApiError(409, 'replace_required', 'x', undefined, 'doc1'), 'a.pdf')).toEqual({
      kind: 'replace_required',
      documentId: 'doc1'
    });
    expect(mapUploadError(new ApiError(409, 'duplicate', 'x', undefined, 'd'), 'a.pdf').kind).toBe(
      'duplicate'
    );
    expect(mapUploadError(new ApiError(413, 'payload_too_large', 'x'), 'a.pdf')).toMatchObject({
      message: expect.stringContaining('10 MB')
    });
    expect(mapUploadError(new ApiError(429, 'rate_limited', 'x', 12), 'a.pdf')).toMatchObject({
      message: expect.stringContaining('12 seconds')
    });
    expect(
      mapUploadError(new ApiError(415, 'unsupported_type', 'Unsupported or corrupt file.'), 'a.pdf')
    ).toMatchObject({
      message: 'Unsupported or corrupt file.'
    });
  });
});
