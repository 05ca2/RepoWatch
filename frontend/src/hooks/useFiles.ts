import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getFile, getFiles } from '../api/endpoints';
import type { ContentPreviewResult } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import type { FileEntry } from '../types';

export function useFiles(client: ApiClient, repoId: string) {
  const [entriesByDir, setEntriesByDir] = useState<Record<string, FileEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!repoId) {
      setEntriesByDir({});
      setLoading(false);
      return;
    }
    let cancelled = false;
    setEntriesByDir({});
    setExpanded(new Set());
    setLoading(true);
    getFiles(client, repoId, '')
      .then((items) => {
        if (cancelled) return;
        setEntriesByDir({ '': items });
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, repoId, version]);

  const toggleDir = useCallback(
    async (entry: FileEntry) => {
      if (expanded.has(entry.path)) {
        setExpanded((prev) => {
          const next = new Set(prev);
          next.delete(entry.path);
          return next;
        });
        return;
      }
      setExpanded((prev) => new Set(prev).add(entry.path));
      if (entriesByDir[entry.path]) {
        return;
      }
      try {
        const children = await getFiles(client, repoId, entry.path);
        setEntriesByDir((prev) => ({ ...prev, [entry.path]: children }));
      } catch (err: unknown) {
        setError(errorMessage(err));
      }
    },
    [client, repoId, expanded, entriesByDir],
  );

  return { entriesByDir, expanded, loading, error, toggleDir, reload };
}

export interface UseFilePreviewResult {
  preview: ContentPreviewResult | null;
  loading: boolean;
  error: string | null;
}

export function useFilePreview(
  client: ApiClient,
  repoId: string,
  entry: FileEntry | null,
): UseFilePreviewResult {
  const [preview, setPreview] = useState<ContentPreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!entry || entry.type !== 'file') {
      setPreview(null);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPreview(null);
    getFile(client, repoId, entry.path)
      .then((result) => {
        if (cancelled) return;
        setPreview(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPreview(null);
        setError(errorMessage(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, repoId, entry]);

  return { preview, loading, error };
}
