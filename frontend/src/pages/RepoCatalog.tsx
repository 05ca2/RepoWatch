import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import { apiClient } from '../api/instance';
import { StatusBadge } from '../components/StatusBadge';
import { useRepos } from '../hooks/useRepos';
import { useStatus } from '../hooks/useStatus';
import type { StatusResponse } from '../types';
import { formatDateTime } from '../utils/format';
import { mergeRepoSummaries } from '../viewModel';
import styles from '../styles/repoCatalog.module.css';

const EMPTY_STATUS: StatusResponse = { uptime: 0, repos: [] };

const TYPE_LABELS: Record<string, string> = {
  local: '本地',
  github: 'GitHub',
  gitlab: 'GitLab',
};

const STATUS_OPTIONS: Array<{ value: 'all' | 'active' | 'archived'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '活跃' },
  { value: 'archived', label: '已归档' },
];

const WATCHER_OPTIONS: Array<{ value: 'all' | 'running' | 'stopped' | 'error'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'running', label: '运行中' },
  { value: 'stopped', label: '已停止' },
  { value: 'error', label: '异常' },
];

const TYPE_OPTIONS: Array<{ value: 'all' | 'local' | 'github' | 'gitlab'; label: string }> = [
  { value: 'all', label: '全部' },
  ...(['local', 'github', 'gitlab'] as const).map((value) => ({
    value,
    label: TYPE_LABELS[value],
  })),
];

const SORT_OPTIONS: Array<{ value: SortOrder; label: string }> = [
  { value: 'default', label: '默认（活跃优先）' },
  { value: 'name-asc', label: '首字母顺序（A→Z）' },
  { value: 'name-desc', label: '首字母倒序（Z→A）' },
  { value: 'time-asc', label: '时间顺序（早→晚）' },
  { value: 'time-desc', label: '时间倒序（晚→早）' },
];

type StatusFilter = 'all' | 'active' | 'archived';
type WatcherFilter = 'all' | 'running' | 'stopped' | 'error';
type TypeFilter = 'all' | 'local' | 'github' | 'gitlab';
type SortOrder = 'default' | 'name-asc' | 'name-desc' | 'time-asc' | 'time-desc';

export interface RepoCatalogProps {
  client?: ApiClient;
}

export function RepoCatalog({ client = apiClient }: RepoCatalogProps) {
  const {
    repos,
    loading: reposLoading,
    error: reposError,
    reload: reloadRepos,
  } = useRepos({ client, includeArchived: true });
  const { status, loading: statusLoading, error: statusError, reload: reloadStatus } =
    useStatus(client);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [watcherFilter, setWatcherFilter] = useState<WatcherFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [sort, setSort] = useState<SortOrder>('default');

  const summaries = useMemo(
    () => mergeRepoSummaries(repos, status ?? EMPTY_STATUS),
    [repos, status],
  );
  const loading = reposLoading || statusLoading;
  const error = reposError || statusError;
  const activeCount = summaries.filter((item) => !item.archived).length;
  const archivedCount = summaries.length - activeCount;

  const hasActiveFilters =
    statusFilter !== 'all' || watcherFilter !== 'all' || typeFilter !== 'all';

  const filteredSorted = useMemo(() => {
    const indexById = new Map(summaries.map((repo, index) => [repo.id, index]));
    const filtered = summaries.filter((repo) => {
      if (statusFilter === 'active' && repo.archived) return false;
      if (statusFilter === 'archived' && !repo.archived) return false;
      if (watcherFilter !== 'all' && repo.watcherState !== watcherFilter) return false;
      if (typeFilter !== 'all' && repo.type !== typeFilter) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      switch (sort) {
        case 'name-asc': {
          const cmp = a.name.localeCompare(b.name, 'zh-Hans-CN', {
            sensitivity: 'base',
            numeric: true,
          });
          return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
        }
        case 'name-desc': {
          const cmp = a.name.localeCompare(b.name, 'zh-Hans-CN', {
            sensitivity: 'base',
            numeric: true,
          });
          return cmp !== 0 ? -cmp : -a.id.localeCompare(b.id);
        }
        case 'time-asc': {
          const cmp = a.createdAt.localeCompare(b.createdAt);
          return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
        }
        case 'time-desc': {
          const cmp = a.createdAt.localeCompare(b.createdAt);
          return cmp !== 0 ? -cmp : -a.id.localeCompare(b.id);
        }
        case 'default':
        default: {
          if (a.archived !== b.archived) {
            return a.archived ? 1 : -1;
          }
          return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
        }
      }
    });
  }, [summaries, statusFilter, watcherFilter, typeFilter, sort]);

  function handleRefresh() {
    reloadRepos();
    reloadStatus();
  }

  function resetFilters() {
    setStatusFilter('all');
    setWatcherFilter('all');
    setTypeFilter('all');
  }

  return (
    <div className={styles.page} data-testid="repo-catalog-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>仓库目录</h1>
          <p className={styles.lead}>查看平台已登记的全部仓库及其监控状态，点击名称进入仓库详情。</p>
        </div>
        <button type="button" onClick={handleRefresh}>
          刷新
        </button>
      </header>

      <div className={styles.stats} aria-label="仓库统计">
        <span>全部：{summaries.length}</span>
        <span>活跃：{activeCount}</span>
        <span>已归档：{archivedCount}</span>
      </div>

      <div className={styles.controls} data-testid="catalog-controls">
        <div className={styles.filterGroup} role="group" aria-label="状态筛选">
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={statusFilter === option.value}
              data-testid={`catalog-filter-status-${option.value}`}
              className={statusFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setStatusFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className={styles.filterGroup} role="group" aria-label="运行状态筛选">
          {WATCHER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={watcherFilter === option.value}
              data-testid={`catalog-filter-watcher-${option.value}`}
              className={watcherFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setWatcherFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className={styles.filterGroup} role="group" aria-label="类型筛选">
          {TYPE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={typeFilter === option.value}
              data-testid={`catalog-filter-type-${option.value}`}
              className={typeFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setTypeFilter(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className={styles.sortField}>
          <span>排序方式</span>
          <span className={styles.sortHint}>时间按加入时间</span>
          <select
            data-testid="catalog-sort"
            aria-label="排序方式"
            value={sort}
            onChange={(event) => setSort(event.target.value as SortOrder)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <span className={styles.count} data-testid="catalog-count">
          显示 {filteredSorted.length} / {summaries.length} 个仓库
        </span>
        {hasActiveFilters ? (
          <button
            type="button"
            className={styles.reset}
            data-testid="catalog-reset-filters"
            onClick={resetFilters}
          >
            重置筛选
          </button>
        ) : null}
      </div>

      {error ? (
        <div className={styles.error} role="alert" data-testid="repo-catalog-error">
          加载失败：{error}
        </div>
      ) : null}
      {loading ? <div className={styles.state}>加载中…</div> : null}
      {!loading && !error && summaries.length === 0 ? (
        <div className={styles.state}>暂无仓库</div>
      ) : null}
      {!loading && !error && summaries.length > 0 && filteredSorted.length === 0 ? (
        <div className={styles.state} data-testid="catalog-empty-filtered">
          没有符合筛选条件的仓库
        </div>
      ) : null}

      <ul className={styles.list} data-testid="catalog-list">
        {filteredSorted.map((repo) => (
          <li key={repo.id} className={styles.item} data-testid={`catalog-repo-${repo.id}`}>
            <div className={styles.itemHeader}>
              <Link to={`/repos/${repo.id}`} className={styles.name}>
                {repo.name}
              </Link>
              <span className={styles.type}>{TYPE_LABELS[repo.type] ?? repo.type}</span>
              <StatusBadge state={repo.watcherState} />
              {repo.archived ? (
                <span className={styles.archived} data-testid={`catalog-archived-${repo.id}`}>
                  已归档
                </span>
              ) : (
                <span className={styles.active}>活跃</span>
              )}
            </div>
            <div className={styles.meta}>
              <span className={styles.location}>
                {repo.type === 'local' ? repo.path : repo.remoteUrl}
              </span>
              <span>上次同步：{formatDateTime(repo.lastSyncedAt)}</span>
              {repo.type !== 'local' ? <span className={styles.cloud}>云端轮询</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
