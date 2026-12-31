import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { messages, type Language } from './messages';

export type { Language } from './messages';

export const DEFAULT_LANGUAGE: Language = 'zh';
export const LANGUAGE_STORAGE_KEY = 'repo-watch-language';

/** 仅 'en' → 'en'，其余（null / 非法 / 缺省）→ 'zh'。 */
export function parseLanguage(raw: string | null): Language {
  return raw === 'en' ? 'en' : DEFAULT_LANGUAGE;
}

let activeLanguage: Language = DEFAULT_LANGUAGE;

export function getActiveLanguage(): Language {
  return activeLanguage;
}

export function setActiveLanguage(language: Language): void {
  activeLanguage = language === 'en' ? 'en' : DEFAULT_LANGUAGE;
}

function translate(language: Language, key: string, vars?: Record<string, string | number>): string {
  const template =
    messages[language][key] ?? messages[DEFAULT_LANGUAGE][key] ?? key;
  if (!vars) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
  );
}

export interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const DEFAULT_CONTEXT: I18nContextValue = {
  language: DEFAULT_LANGUAGE,
  setLanguage: () => undefined,
  t: (key, vars) => translate(DEFAULT_LANGUAGE, key, vars),
};

export const I18nContext = createContext<I18nContextValue>(DEFAULT_CONTEXT);

function readInitialLanguage(): Language {
  try {
    return parseLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

function persistLanguage(language: Language): void {
  setActiveLanguage(language);
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // 存储不可用时忽略
  }
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readInitialLanguage);

  useEffect(() => {
    persistLanguage(language);
  }, [language]);

  // 渲染期同步 activeLanguage，保证同一次渲染中非 React 模块读到当前语言
  setActiveLanguage(language);

  const setLanguage = useCallback((next: Language) => {
    const normalized = next === 'en' ? 'en' : DEFAULT_LANGUAGE;
    setLanguageState(normalized);
    persistLanguage(normalized);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      t: (key, vars) => translate(language, key, vars),
    }),
    [language, setLanguage],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
