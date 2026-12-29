import { useMemo } from 'react';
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
  const summaries = useMemo(
    () => mergeRepoSummaries(repos, status ?? EMPTY_STATUS),
    [repos, status],
  );
  const loading = reposLoading || statusLoading;
  const error = reposError || statusError;
  const activeCount = summaries.filter((item) => !item.archived).length;
  const archivedCount = summaries.length - activeCount;

  function handleRefresh() {
    reloadRepos();
    reloadStatus();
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

      {error ? (
        <div className={styles.error} role="alert" data-testid="repo-catalog-error">
          加载失败：{error}
        </div>
      ) : null}
      {loading ? <div className={styles.state}>加载中…</div> : null}
      {!loading && !error && summaries.length === 0 ? (
        <div className={styles.state}>暂无仓库</div>
      ) : null}

      <ul className={styles.list}>
        {summaries.map((repo) => (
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
