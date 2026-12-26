import { createContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useSettings } from '../settings/SettingsContext';
import type { ThemeMode } from '../settings/SettingsContext';

export type ResolvedTheme = 'dark' | 'light';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return true;
  }
}

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  if (mode === 'system') {
    return prefersDark ? 'dark' : 'light';
  }
  return mode;
}

export const ResolvedThemeContext = createContext<ResolvedTheme | null>(null);

/** 只做派生/副作用：读取 SettingsContext，把 theme/accent 写到 <html> 并同步 color-scheme。 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const [prefersDark, setPrefersDark] = useState<boolean>(() => systemPrefersDark());

  useEffect(() => {
    if (settings.theme !== 'system') {
      return;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia(DARK_QUERY);
    setPrefersDark(mediaQuery.matches);
    const handleChange = (event: { matches: boolean }) => {
      setPrefersDark(event.matches);
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
    if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
    return undefined;
  }, [settings.theme]);

  const resolved = resolveTheme(settings.theme, prefersDark);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.accent = settings.accent;
    root.style.colorScheme = resolved;
  }, [resolved, settings.accent]);

  return (
    <ResolvedThemeContext.Provider value={resolved}>{children}</ResolvedThemeContext.Provider>
  );
}
