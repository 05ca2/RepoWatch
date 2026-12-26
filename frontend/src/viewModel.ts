import type { Repository, StatusResponse } from './types';

export type WatcherState = 'running' | 'stopped' | 'error';

/**
 * 前端视图模型：Repository 不含 watcherState，Dashboard 需要状态展示。
 * 数据来源（Phase 3）：同时读取 GET /api/repos 与 GET /api/status，按 id 合并。
 */
export type RepoSummary = Repository & {
  lastSyncedAt: string | null;
  watcherState: WatcherState;
};

export function mergeRepoSummaries(
  repos: Repository[],
  status: StatusResponse,
): RepoSummary[] {
  const statusById = new Map(status.repos.map((item) => [item.id, item]));
  return repos.map((repo) => {
    const state = statusById.get(repo.id);
    return {
      ...repo,
      lastSyncedAt: state ? state.lastSyncedAt : repo.lastSyncedAt,
      watcherState: state ? state.watcherState : 'stopped',
    };
  });
}
