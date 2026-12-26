import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { listRepos } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import type { Repository } from '../types';

export interface UseReposOptions {
  client?: ApiClient;
  includeArchived?: boolean;
}

export function useRepos(options: UseReposOptions = {}) {
  const { client = apiClient, includeArchived = false } = options;
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listRepos(client, includeArchived)
      .then((list) => {
        if (cancelled) return;
        setRepos(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, includeArchived, version]);

  return { repos, loading, error, reload };
}
