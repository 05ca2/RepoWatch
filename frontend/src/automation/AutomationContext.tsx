import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ApiClient } from '../api/client';
import { getAutomationSettings, updateAutomationSettings } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import type { AutomationSettings, UpdateAutomationSettingsBody } from '../types';

export interface AutomationSettingsContextValue {
  settings: AutomationSettings;
  loading: boolean;
  error: string | null;
  updateSettings: (patch: UpdateAutomationSettingsBody) => Promise<void>;
  reload: () => void;
}

const NOOP: AutomationSettingsContextValue = {
  settings: {
    realtimeAutomationEnabled: true,
    scheduledAutomationEnabled: true,
    syncIntervalMs: 180_000,
  },
  loading: false,
  error: null,
  updateSettings: async () => undefined,
  reload: () => undefined,
};

export const AutomationSettingsContext = createContext<AutomationSettingsContextValue>(NOOP);

export interface AutomationSettingsProviderProps {
  client?: ApiClient;
  children: ReactNode;
}

export function AutomationSettingsProvider({
  client = apiClient,
  children,
}: AutomationSettingsProviderProps) {
  const [settings, setSettings] = useState<AutomationSettings>(NOOP.settings);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getAutomationSettings(client)
      .then((next) => {
        if (cancelled) return;
        setSettings(next);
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
  }, [client, version]);

  const updateSettings = useCallback(
    async (patch: UpdateAutomationSettingsBody): Promise<void> => {
      try {
        const next = await updateAutomationSettings(client, patch);
        if (mountedRef.current) {
          setSettings(next);
          setError(null);
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(errorMessage(err));
        }
      }
    },
    [client],
  );

  const reload = useCallback(() => setVersion((value) => value + 1), []);

  const value = useMemo<AutomationSettingsContextValue>(
    () => ({ settings, loading, error, updateSettings, reload }),
    [settings, loading, error, updateSettings, reload],
  );

  return (
    <AutomationSettingsContext.Provider value={value}>
      {children}
    </AutomationSettingsContext.Provider>
  );
}

export function useAutomationSettings(): AutomationSettingsContextValue {
  return useContext(AutomationSettingsContext);
}
