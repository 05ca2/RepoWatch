import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getStatus } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import type { StatusResponse } from '../types';

export function useStatus(client: ApiClient = apiClient) {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getStatus(client)
      .then((result) => {
        if (cancelled) return;
        setStatus(result);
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
  }, [client, version]);

  return { status, loading, error, reload };
}
