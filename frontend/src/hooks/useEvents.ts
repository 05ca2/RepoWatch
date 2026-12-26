import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getEvents } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import type { Event, EventQuery, Repository } from '../types';

export function useEvents(client: ApiClient, repoId: string, query: EventQuery) {
  const queryKey = JSON.stringify(query);
  const [events, setEvents] = useState<Event[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const eventsRef = useRef<Event[]>([]);
  useEffect(() => {
    eventsRef.current = events;
  }, [events]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!repoId) {
      setEvents([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    getEvents(client, repoId, query)
      .then((page) => {
        if (cancelled) return;
        setEvents(page.items);
        setTotal(page.total);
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
    // query 经 queryKey 序列化后作为依赖，避免调用方未 memoize 时重复请求
  }, [client, repoId, queryKey, version]);

  const prependEvent = useCallback((event: Event) => {
    if (eventsRef.current.some((item) => item.id === event.id)) {
      return;
    }
    setEvents((prev) => {
      if (prev.some((item) => item.id === event.id)) {
        return prev;
      }
      return [event, ...prev];
    });
    setTotal((prev) => prev + 1);
  }, []);

  return { events, total, loading, error, reload, prependEvent };
}

/**
 * Dashboard 全局时间线：Phase 0 无全局事件端点，按 Phase 3 spec §4.3
 * 对每个活跃仓库取 pageSize=5 的事件，按 timestamp 合并排序取前 limit 条。
 * 若后续后端提供全局事件端点则切换为直接请求。
 */
export function useGlobalTimeline(client: ApiClient, repos: Repository[], limit = 10) {
  const repoKey = repos.map((repo) => repo.id).join(',');
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    const ids = repoKey ? repoKey.split(',') : [];
    if (ids.length === 0) {
      setEvents([]);
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all(ids.map((id) => getEvents(client, id, { page: 1, pageSize: 5 })))
      .then((pages) => {
        if (cancelled) return;
        const merged = pages
          .flatMap((page) => page.items)
          .sort((a, b) => {
            const diff = Date.parse(b.timestamp) - Date.parse(a.timestamp);
            return diff !== 0 ? diff : b.seq - a.seq;
          })
          .slice(0, limit);
        setEvents(merged);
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
  }, [client, repoKey, limit, version]);

  return { events, loading, error, reload };
}
