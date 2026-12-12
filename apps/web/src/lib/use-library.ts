'use client';
import type { DocumentDto } from '@lumen/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { documentsApi } from './documents-api';
import { POLL_START_MS, hasInFlight, nextPollDelay, toLibDocs, type LibDoc } from './library-model';
import { mapUploadError, precheckFile } from './upload-errors';

export type Toast = { id: number; kind: 'ok' | 'error' | 'info'; text: string };
export type ReplaceRequest = { file: File; existing: LibDoc; canKeepBoth: boolean };

const signature = (docs: DocumentDto[]) =>
  docs.map((d) => `${d.id}:${d.status}:${d.isCurrent}:${d.progress?.label ?? ''}`).join('|');

/**
 * The user's library: loaded from GET /documents, polled with back-off while anything is processing,
 * with optimistic uploads and deletes that roll back on error.
 */
export function useLibrary() {
  const [docs, setDocs] = useState<DocumentDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [uploading, setUploading] = useState<{ tempId: string; name: string }[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set()); // optimistically deleted names
  const [toast, setToast] = useState<Toast | null>(null);
  const [replaceReq, setReplaceReq] = useState<ReplaceRequest | null>(null);
  const [deleteReq, setDeleteReq] = useState<LibDoc | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const delay = useRef(POLL_START_MS);
  const sig = useRef('');
  const docsRef = useRef<DocumentDto[]>([]);
  const [pollTick, setPollTick] = useState(0); // bump to restart the polling loop at full speed

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    setToast({ id: Date.now() + Math.random(), kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast((cur) => (cur?.id === toast.id ? null : cur)), 6500);
    return () => clearTimeout(t);
  }, [toast]);

  const apply = useCallback((next: DocumentDto[]) => {
    const changed = signature(next) !== sig.current;
    sig.current = signature(next);
    docsRef.current = next;
    setDocs(next);
    return changed;
  }, []);

  const refresh = useCallback(async () => {
    try {
      const changed = apply(await documentsApi.list());
      setLoaded(true);
      return changed;
    } catch {
      setLoaded(true);
      return false;
    }
  }, [apply]);

  const speedUp = useCallback(() => {
    delay.current = POLL_START_MS;
    setPollTick((n) => n + 1);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll only while something is processing; stop (and clean up) otherwise.
  const inFlight = hasInFlight(docs);
  useEffect(() => {
    if (!inFlight) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const tick = async () => {
      const changed = await refresh();
      if (stopped) return;
      delay.current = nextPollDelay(delay.current, changed);
      timer = setTimeout(() => void tick(), delay.current);
    };
    timer = setTimeout(() => void tick(), delay.current);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [inFlight, refresh, pollTick]);

  const items: LibDoc[] = useMemo(() => {
    const real = toLibDocs(docs).filter((d) => !hidden.has(d.name));
    const temps: LibDoc[] = uploading.map((u) => ({
      id: u.tempId,
      name: u.name,
      version: 1,
      status: 'processing',
      pages: null,
      createdAt: new Date().toISOString(),
      progressLabel: 'Uploading…',
      progressPct: 3,
      error: null,
      updating: null,
      failedUpdate: null,
      uploading: true
    }));
    return [...temps, ...real];
  }, [docs, uploading, hidden]);

  const sendOne = useCallback(
    async (file: File, opts: { keepBoth?: boolean; replaceId?: string } = {}): Promise<boolean> => {
      const tempId = `tmp-${Date.now()}-${Math.random()}`;
      if (!opts.replaceId) setUploading((u) => [{ tempId, name: file.name }, ...u]);
      try {
        if (opts.replaceId) await documentsApi.replace(opts.replaceId, file);
        else await documentsApi.upload(file, opts.keepBoth);
        speedUp();
        // The server has the file once the upload resolves, but a single list call can fail or
        // run early (and polling only runs while something is marked processing), which left the
        // card missing until a reload. Retry briefly until the document shows up in the list.
        for (let attempt = 0; attempt < 6; attempt++) {
          await refresh();
          if (opts.replaceId || docsRef.current.some((d) => d.name === file.name)) break; // a replace already has its card
          await new Promise((r) => setTimeout(r, 700));
        }
        return true;
      } catch (e) {
        const failure = mapUploadError(e, file.name);
        if (failure.kind === 'replace_required') {
          await refresh();
          const existing = toLibDocs(docsRef.current).find((d) =>
            docsRef.current.some((r) => r.id === failure.documentId && r.name === d.name)
          );
          if (existing) setReplaceReq({ file, existing, canKeepBoth: true });
          else notify('error', `"${file.name}" already exists. Delete it first, or rename your file.`);
        } else {
          notify(failure.kind === 'duplicate' ? 'info' : 'error', failure.message);
        }
        return false;
      } finally {
        setUploading((u) => u.filter((x) => x.tempId !== tempId));
      }
    },
    [notify, refresh, speedUp]
  );

  const addFiles = useCallback(
    async (files: File[]) => {
      for (const file of files) {
        const problem = precheckFile(file);
        if (problem) notify('error', problem);
        else await sendOne(file);
      }
    },
    [notify, sendOne]
  );

  /** Card "Replace": the user picked a new file for an existing document. */
  const askReplace = useCallback(
    (existing: LibDoc, file: File) => {
      const problem = precheckFile(file);
      if (problem) return notify('error', problem);
      setReplaceReq({ file, existing, canKeepBoth: false });
    },
    [notify]
  );

  const confirmReplace = useCallback(
    async (mode: 'replace' | 'keepBoth') => {
      if (!replaceReq) return;
      setDialogBusy(true);
      const ok =
        mode === 'replace'
          ? await sendOne(replaceReq.file, { replaceId: replaceReq.existing.id })
          : await sendOne(replaceReq.file, { keepBoth: true });
      setDialogBusy(false);
      if (ok) setReplaceReq(null);
      else setReplaceReq((cur) => cur); // errors are toasted; the dialog stays so the user can cancel or retry
    },
    [replaceReq, sendOne]
  );

  const confirmDelete = useCallback(async () => {
    const target = deleteReq;
    if (!target) return;
    setDialogBusy(true);
    setHidden((h) => new Set(h).add(target.name)); // optimistic
    try {
      await documentsApi.remove(target.id);
      setDeleteReq(null);
      notify('ok', `Deleted “${target.name}” and everything taken from it.`);
      await refresh();
    } catch (e) {
      setHidden((h) => {
        const n = new Set(h);
        n.delete(target.name);
        return n;
      });
      setDeleteReq(null);
      notify('error', e instanceof Error ? e.message : 'Could not delete the document. Nothing was removed.');
    } finally {
      setDialogBusy(false);
      setHidden((h) => {
        const n = new Set(h);
        n.delete(target.name);
        return n;
      });
    }
  }, [deleteReq, notify, refresh]);

  return {
    items,
    loaded,
    toast,
    dismissToast: () => setToast(null),
    addFiles,
    askReplace,
    replaceReq,
    cancelReplace: () => setReplaceReq(null),
    confirmReplace,
    deleteReq,
    askDelete: setDeleteReq,
    cancelDelete: () => setDeleteReq(null),
    confirmDelete,
    dialogBusy,
    refresh
  };
}
