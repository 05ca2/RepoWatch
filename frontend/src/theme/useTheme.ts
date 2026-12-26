import { useContext } from 'react';
import { useSettings } from '../settings/SettingsContext';
import type { Accent, ThemeMode } from '../settings/SettingsContext';
import {
  ResolvedThemeContext,
  resolveTheme,
  systemPrefersDark,
  type ResolvedTheme,
} from './ThemeProvider';

export interface UseThemeResult {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  accent: Accent;
  setTheme: (theme: ThemeMode) => void;
  setAccent: (accent: Accent) => void;
}

/** 读取当前主题偏好与解析后的实际主题（system 已解析为 dark/light）。 */
export function useTheme(): UseThemeResult {
  const { settings, setTheme, setAccent } = useSettings();
  const contextResolved = useContext(ResolvedThemeContext);
  const resolvedTheme: ResolvedTheme =
    contextResolved ?? resolveTheme(settings.theme, systemPrefersDark());

  return {
    theme: settings.theme,
    resolvedTheme,
    accent: settings.accent,
    setTheme,
    setAccent,
  };
}
