import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type ThemeMode = 'dark' | 'light' | 'system';
export type Accent = 'blue' | 'green' | 'purple' | 'orange' | 'cyan';
export type TimelineDensity = 'comfortable' | 'compact';

export interface Settings {
  theme: ThemeMode;
  accent: Accent;
  sidebarCollapsed: boolean;
  timelineDensity: TimelineDensity;
}

export const SETTINGS_STORAGE_KEY = 'repo-watch-settings';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: 'blue',
  sidebarCollapsed: false,
  timelineDensity: 'comfortable',
};

export const THEME_MODES: ThemeMode[] = ['dark', 'light', 'system'];
export const ACCENTS: Accent[] = ['blue', 'green', 'purple', 'orange', 'cyan'];
export const TIMELINE_DENSITIES: TimelineDensity[] = ['comfortable', 'compact'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 容错解析持久化偏好：非法 JSON/未知值/缺字段逐项回落默认，不抛错。 */
export function parseSettings(raw: string | null): Settings {
  if (!raw) {
    return { ...DEFAULT_SETTINGS };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (!isRecord(parsed)) {
    return { ...DEFAULT_SETTINGS };
  }
  const theme = THEME_MODES.includes(parsed.theme as ThemeMode)
    ? (parsed.theme as ThemeMode)
    : DEFAULT_SETTINGS.theme;
  const accent = ACCENTS.includes(parsed.accent as Accent)
    ? (parsed.accent as Accent)
    : DEFAULT_SETTINGS.accent;
  const sidebarCollapsed =
    typeof parsed.sidebarCollapsed === 'boolean'
      ? parsed.sidebarCollapsed
      : DEFAULT_SETTINGS.sidebarCollapsed;
  const timelineDensity = TIMELINE_DENSITIES.includes(parsed.timelineDensity as TimelineDensity)
    ? (parsed.timelineDensity as TimelineDensity)
    : DEFAULT_SETTINGS.timelineDensity;
  return { theme, accent, sidebarCollapsed, timelineDensity };
}

function readStorage(): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(SETTINGS_STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function writeStorage(settings: Settings): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    // localStorage 不可用（隐私模式/配额）时忽略，仅保留内存态
  }
}

export interface SettingsContextValue {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  setTheme: (theme: ThemeMode) => void;
  setAccent: (accent: Accent) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setTimelineDensity: (density: TimelineDensity) => void;
}

const NOOP = () => undefined;

/** 默认 context 值：组件在无 Provider 环境（如单测直接渲染）下仍可读取默认偏好。 */
export const SettingsContext = createContext<SettingsContextValue>({
  settings: DEFAULT_SETTINGS,
  updateSettings: NOOP,
  setTheme: NOOP,
  setAccent: NOOP,
  setSidebarCollapsed: NOOP,
  setTimelineDensity: NOOP,
});

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(() => parseSettings(readStorage()));

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next: Settings = { ...prev, ...patch };
      writeStorage(next);
      return next;
    });
  }, []);

  const value = useMemo<SettingsContextValue>(
    () => ({
      settings,
      updateSettings,
      setTheme: (theme) => updateSettings({ theme }),
      setAccent: (accent) => updateSettings({ accent }),
      setSidebarCollapsed: (sidebarCollapsed) => updateSettings({ sidebarCollapsed }),
      setTimelineDensity: (timelineDensity) => updateSettings({ timelineDensity }),
    }),
    [settings, updateSettings],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}
