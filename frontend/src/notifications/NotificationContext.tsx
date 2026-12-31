import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { connectEventStream } from '../api/sse';
import { SSE_URL } from '../constants';
import { tr } from '../i18n/translate';
import type { Event } from '../types';
import { ACTION_LABELS, RUN_STATUS_LABELS } from '../utils/format';

export const NOTIFICATIONS_STORAGE_KEY = 'repo-watch-notifications';
export const NOTIFICATION_SETTINGS_STORAGE_KEY = 'repo-watch-notification-settings';

const MAX_NOTIFICATIONS = 50;

export interface AppNotification {
  id: string;
  eventId: string;
  kind: 'cloud' | 'task';
  title: string;
  body: string;
  timestamp: string;
  repoId: string;
  link: string;
  read: boolean;
}

export interface NotificationPreferences {
  browserNotifications: boolean;
  notifyCloud: boolean;
  notifyTaskFailure: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  browserNotifications: false,
  notifyCloud: true,
  notifyTaskFailure: true,
};

export interface NotificationContextValue {
  items: AppNotification[];
  unreadCount: number;
  preferences: NotificationPreferences;
  markRead(id: string): void;
  markAllRead(): void;
  clearAll(): void;
  updatePreferences(patch: Partial<NotificationPreferences>): void;
}

const NOOP = () => undefined;
export const NotificationContext = createContext<NotificationContextValue>({
  items: [],
  unreadCount: 0,
  preferences: DEFAULT_NOTIFICATION_PREFERENCES,
  markRead: NOOP,
  markAllRead: NOOP,
  clearAll: NOOP,
  updatePreferences: NOOP,
});


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function parseNotifications(raw: string | null): AppNotification[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const result: AppNotification[] = [];
  for (const item of parsed.slice(0, MAX_NOTIFICATIONS)) {
    if (!isRecord(item)) continue;
    const id = asString(item.id);
    const eventId = asString(item.eventId, id);
    if (!id || !eventId) continue;
    result.push({
      id,
      eventId,
      kind: item.kind === 'task' || item.kind === 'cloud' ? item.kind : 'cloud',
      title: asString(item.title, tr('notification.defaultTitle')),
      body: asString(item.body),
      timestamp: asString(item.timestamp, new Date(0).toISOString()),
      repoId: asString(item.repoId),
      link: asString(item.link, '/'),
      read: typeof item.read === 'boolean' ? item.read : false,
    });
  }
  return result;
}

export function parseNotificationPreferences(raw: string | null): NotificationPreferences {
  if (!raw) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
  if (!isRecord(parsed)) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  return {
    browserNotifications:
      typeof parsed.browserNotifications === 'boolean'
        ? parsed.browserNotifications
        : DEFAULT_NOTIFICATION_PREFERENCES.browserNotifications,
    notifyCloud:
      typeof parsed.notifyCloud === 'boolean'
        ? parsed.notifyCloud
        : DEFAULT_NOTIFICATION_PREFERENCES.notifyCloud,
    notifyTaskFailure:
      typeof parsed.notifyTaskFailure === 'boolean'
        ? parsed.notifyTaskFailure
        : DEFAULT_NOTIFICATION_PREFERENCES.notifyTaskFailure,
  };
}

function readStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // localStorage 不可用时仅保留内存态
  }
}

function buildNotification(event: Event, prefs: NotificationPreferences): AppNotification | null {
  const detail = event.detail;
  if (event.category === 'cloud' && prefs.notifyCloud) {
    let body = event.repoId;
    if (
      detail.action === 'pr_open' ||
      detail.action === 'pr_merge' ||
      detail.action === 'pr_close' ||
      detail.action === 'issue_open' ||
      detail.action === 'issue_close'
    ) {
      body = `#${detail.number} ${detail.title}`;
    } else if (detail.action === 'cloud_push') {
      body = `${detail.ref} · ${tr('notification.commits', { count: detail.commitCount })}`;
    }
    return {
      id: event.id,
      eventId: event.id,
      kind: 'cloud',
      title: tr('notification.cloudTitle', { action: ACTION_LABELS[event.action] }),
      body,
      timestamp: event.timestamp,
      repoId: event.repoId,
      link: `/repos/${event.repoId}`,
      read: false,
    };
  }
  if (
    event.category === 'task' &&
    detail.action === 'task_run' &&
    (detail.status === 'failed' || detail.status === 'timeout' || detail.status === 'skipped') &&
    prefs.notifyTaskFailure
  ) {
    return {
      id: event.id,
      eventId: event.id,
      kind: 'task',
      title: tr('notification.taskTitle', { status: RUN_STATUS_LABELS[detail.status], taskName: detail.taskName }),
      body: tr('notification.exitCode', { exitCode: detail.exitCode ?? '—' }),
      timestamp: event.timestamp,
      repoId: event.repoId,
      link: '/automation/console',
      read: false,
    };
  }
  return null;
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<AppNotification[]>(() =>
    parseNotifications(readStorage(NOTIFICATIONS_STORAGE_KEY)),
  );
  const [preferences, setPreferences] = useState<NotificationPreferences>(() =>
    parseNotificationPreferences(readStorage(NOTIFICATION_SETTINGS_STORAGE_KEY)),
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;

  const commitItems = useCallback((next: AppNotification[]) => {
    itemsRef.current = next;
    setItems(next);
    writeStorage(NOTIFICATIONS_STORAGE_KEY, next);
  }, []);

  useEffect(() => {
    const connection = connectEventStream(SSE_URL, {
      onEvent: (event) => {
        if (itemsRef.current.some((item) => item.eventId === event.id)) {
          return;
        }
        const notification = buildNotification(event, preferencesRef.current);
        if (!notification) {
          return;
        }
        commitItems([notification, ...itemsRef.current].slice(0, MAX_NOTIFICATIONS));
        const prefs = preferencesRef.current;
        if (
          prefs.browserNotifications &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification(notification.title, { body: notification.body });
          } catch {
            // 浏览器桌面通知失败不影响站内通知
          }
        }
      },
    });
    return () => connection.close();
  }, [commitItems]);

  const markRead = useCallback(
    (id: string) =>
      commitItems(itemsRef.current.map((item) => (item.id === id ? { ...item, read: true } : item))),
    [commitItems],
  );
  const markAllRead = useCallback(
    () => commitItems(itemsRef.current.map((item) => ({ ...item, read: true }))),
    [commitItems],
  );
  const clearAll = useCallback(() => commitItems([]), [commitItems]);
  const updatePreferences = useCallback((patch: Partial<NotificationPreferences>) => {
    const next = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    writeStorage(NOTIFICATION_SETTINGS_STORAGE_KEY, next);
  }, []);

  const unreadCount = useMemo(
    () => items.reduce((count, item) => (item.read ? count : count + 1), 0),
    [items],
  );
  const value = useMemo<NotificationContextValue>(
    () => ({ items, unreadCount, preferences, markRead, markAllRead, clearAll, updatePreferences }),
    [items, unreadCount, preferences, markRead, markAllRead, clearAll, updatePreferences],
  );

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotification(): NotificationContextValue {
  return useContext(NotificationContext);
}
