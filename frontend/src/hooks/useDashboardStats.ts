import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getEvents } from '../api/endpoints';
import type { EventQuery, Repository } from '../types';

export interface DashboardStats {
  total: number | null;
  today: number | null;
  file: number | null;
  git: number | null;
  cloud: number | null;
  activeRepos: number | null;
  archivedRepos: number | null;
}

const EMPTY_STATS: DashboardStats = {
  total: null,
  today: null,
  file: null,
  git: null,
  cloud: null,
  activeRepos: null,
  archivedRepos: null,
};

type StatKey = 'total' | 'today' | 'file' | 'git' | 'cloud';

/** 本地时区当日 00:00 的 ISO 字符串（stat-today 的 from 参数）。 */
export function startOfTodayIso(now: Date = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

export interface UseDashboardStatsOptions {
  enabled?: boolean;
  /**
   * 由 Dashboard 统一拉取的完整仓库列表（含归档，来自唯一的 includeArchived=1 请求）；
   * null 表示列表请求失败/不可用 → 所有统计卡降级为 '-'。
   */
  repos?: Repository[] | null;
  /** 仓库签名（id+archived）：仓库列表变化（注册/归档）后重新拉取。 */
  repoKey?: string;
}

/**
 * Dashboard 统计卡片聚合（Phase 6 spec §4.1 / Phase 8W §3.4）：
 * 不再自行请求 /api/repos，复用 Dashboard 传入的同一份 includeArchived=1 仓库列表；
 * 仅统计活跃（非 archived）仓库；每活跃仓库 5 次请求（总/今日/file/git/cloud，pageSize=1 取 total）；
 * 挂载时快照（不接 SSE），支持手动 reload；单卡任一仓库请求失败 → 该卡为 null（显示 '-'）。
 */
export function useDashboardStats(client: ApiClient, options: UseDashboardStatsOptions = {}) {
  const { enabled = true, repos = null, repoKey = '' } = options;
  const [stats, setStats] = useState<DashboardStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setLoading(true);

    const queries: Array<[StatKey, EventQuery]> = [
      ['total', { page: 1, pageSize: 1 }],
      ['today', { page: 1, pageSize: 1, from: startOfTodayIso() }],
      ['file', { page: 1, pageSize: 1, category: 'file' }],
      ['git', { page: 1, pageSize: 1, category: 'git' }],
      ['cloud', { page: 1, pageSize: 1, category: 'cloud' }],
    ];

    async function run() {
      if (repos === null) {
        // 仓库列表失败：所有统计卡降级为 '-'
        if (!cancelled) {
          setStats(EMPTY_STATS);
          setLoading(false);
        }
        return;
      }
      const active = repos.filter((repo) => !repo.archived);
      const entries = await Promise.all(
        queries.map(async ([key, query]) => {
          const results = await Promise.allSettled(
            active.map((repo) => getEvents(client, repo.id, query)),
          );
          if (results.some((result) => result.status === 'rejected')) {
            return [key, null] as const;
          }
          const sum = results.reduce(
            (acc, result) => acc + (result.status === 'fulfilled' ? result.value.total : 0),
            0,
          );
          return [key, sum] as const;
        }),
      );
      if (cancelled) {
        return;
      }
      const next: DashboardStats = {
        ...EMPTY_STATS,
        activeRepos: active.length,
        archivedRepos: repos.length - active.length,
      };
      for (const [key, value] of entries) {
        next[key] = value;
      }
      setStats(next);
      setLoading(false);
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [client, enabled, repos, repoKey, version]);

  return { stats, loading, reload };
}
