import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import type { ApiClient } from '../api/client';
import { searchAll } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useSettings } from '../settings/SettingsContext';
import type { SearchResponse } from '../types';
import { ACTION_LABELS, formatDateTime } from '../utils/format';
import styles from '../styles/commandPalette.module.css';

const DEBOUNCE_MS = 250;

interface PaletteOption {
  key: string;
  group: string;
  label: string;
  detail: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  client?: ApiClient;
}

export function CommandPalette({ client = apiClient }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { settings, setTheme, setSidebarCollapsed } = useSettings();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResult(null);
    setLoading(false);
    setSearchError(null);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, close]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !trimmed) {
      setResult(null);
      setLoading(false);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setSearchError(null);
    const timer = setTimeout(() => {
      searchAll(client, trimmed, 5)
        .then((data) => {
          if (cancelled) return;
          setResult(data);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setResult(null);
          setLoading(false);
          setSearchError(errorMessage(err));
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, open, query]);

  const execute = useCallback(
    (option: PaletteOption) => {
      option.onSelect();
      close();
    },
    [close],
  );

  const options = useMemo<PaletteOption[]>(() => {
    const nav: PaletteOption[] = [
      { key: 'nav-home', group: '页面导航', label: '概览', detail: '/', onSelect: () => navigate('/') },
      { key: 'nav-repos', group: '页面导航', label: '仓库目录', detail: '/repos', onSelect: () => navigate('/repos') },
      { key: 'nav-manage', group: '页面导航', label: '仓库管理', detail: '/manage', onSelect: () => navigate('/manage') },
      { key: 'nav-console', group: '页面导航', label: '总控制台', detail: '/automation/console', onSelect: () => navigate('/automation/console') },
      { key: 'nav-agents', group: '页面导航', label: '智能体面板', detail: '/automation/agents', onSelect: () => navigate('/automation/agents') },
      { key: 'nav-settings', group: '页面导航', label: '设置', detail: '/settings', onSelect: () => navigate('/settings') },
      { key: 'nav-manual', group: '页面导航', label: '用户手册', detail: '/manual', onSelect: () => navigate('/manual') },
      {
        key: 'action-theme',
        group: '快捷动作',
        label: '切换主题',
        detail: settings.theme === 'dark' ? '切换到亮色' : '切换到暗色',
        onSelect: () => setTheme(settings.theme === 'dark' ? 'light' : 'dark'),
      },
      {
        key: 'action-sidebar',
        group: '快捷动作',
        label: settings.sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏',
        detail: '侧边栏',
        onSelect: () => setSidebarCollapsed(!settings.sidebarCollapsed),
      },
    ];
    const needle = query.trim().toLowerCase();
    const filteredNav = needle
      ? nav.filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(needle))
      : nav;
    if (!result || !needle) {
      return filteredNav;
    }
    const repoOptions: PaletteOption[] = result.repos.map((repo) => ({
      key: `repo-${repo.id}`,
      group: '仓库',
      label: repo.name,
      detail: repo.path ?? repo.remoteUrl ?? repo.type,
      onSelect: () => navigate(`/repos/${repo.id}`),
    }));
    const taskOptions: PaletteOption[] = result.tasks.map((task) => ({
      key: `task-${task.id}`,
      group: '任务',
      label: task.name,
      detail: `${task.agent} · ${task.repoId}`,
      onSelect: () => navigate('/automation/console'),
    }));
    const eventOptions: PaletteOption[] = result.events.map((event) => ({
      key: `event-${event.id}`,
      group: '事件',
      label: ACTION_LABELS[event.action],
      detail: `${event.filePath ?? JSON.stringify(event.detail)} · ${formatDateTime(event.timestamp)}`,
      onSelect: () => navigate(`/repos/${event.repoId}`),
    }));
    return [...filteredNav, ...repoOptions, ...taskOptions, ...eventOptions];
  }, [navigate, query, result, settings.theme, settings.sidebarCollapsed, setTheme, setSidebarCollapsed]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, result, open]);

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (options.length === 0) return;
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => (index + delta + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = options[activeIndex];
      if (option) execute(option);
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ option: PaletteOption; index: number }>>();
    options.forEach((option, index) => {
      const list = map.get(option.group) ?? [];
      list.push({ option, index });
      map.set(option.group, list);
    });
    return [...map.entries()];
  }, [options]);

  const trimmed = query.trim();

  return (
    <div className={styles.wrapper}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label="打开命令面板"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
      >
        <Search aria-hidden="true" size={16} />
        <span className={styles.triggerLabel}>搜索…</span>
        <kbd className={styles.shortcut}>⌘K</kbd>
      </button>
      {open ? (
        <div className={styles.overlay} onMouseDown={() => close()}>
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-label="命令面板"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className={styles.inputRow}>
              <Search aria-hidden="true" size={16} />
              <input
                ref={inputRef}
                aria-label="搜索仓库、任务或事件"
                placeholder="搜索仓库、任务或事件…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleInputKeyDown}
              />
              <button
                type="button"
                className={styles.close}
                aria-label="关闭命令面板"
                onClick={close}
              >
                <X aria-hidden="true" size={14} />
              </button>
            </div>
            <div className={styles.body}>
              {searchError ? (
                <div className={styles.error} role="alert">
                  {searchError}
                </div>
              ) : null}
              {loading ? <div className={styles.state}>搜索中…</div> : null}
              {!loading && trimmed && options.length === 0 ? (
                <div className={styles.state}>无匹配结果</div>
              ) : null}
              {grouped.map(([group, items]) => (
                <div key={group} className={styles.group}>
                  <div className={styles.groupTitle}>{group}</div>
                  {items.map(({ option, index }) => (
                    <button
                      key={option.key}
                      type="button"
                      className={styles.option}
                      aria-selected={index === activeIndex}
                      data-active={index === activeIndex ? 'true' : 'false'}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => execute(option)}
                    >
                      <span className={styles.optionLabel}>{option.label}</span>
                      <span className={styles.optionDetail}>{option.detail}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <footer className={styles.footer}>↑↓ 选择 · Enter 执行 · Esc 关闭</footer>
          </div>
        </div>
      ) : null}
    </div>
  );
}
