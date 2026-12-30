import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Clock,
  Cloud,
  FileText,
  FolderGit2,
  GitBranch,
} from 'lucide-react';
import type { ApiClient } from '../api/client';
import { apiClient } from '../api/instance';
import { EventList } from '../components/EventList';
import { OverviewCharts } from '../components/OverviewCharts';
import { StatCard } from '../components/StatCard';
import { SyncStatus } from '../components/SyncStatus';
import { useDashboardStats } from '../hooks/useDashboardStats';
import { useGlobalTimeline } from '../hooks/useEvents';
import { useRepos } from '../hooks/useRepos';
import { useStatus } from '../hooks/useStatus';
import type { StatusResponse } from '../types';
import { mergeRepoSummaries, type RepoSummary } from '../viewModel';
import styles from '../styles/dashboard.module.css';

const TYPE_LABELS: Record<RepoSummary['type'], string> = {
  local: '本地',
  github: 'GitHub',
  gitlab: 'GitLab',
};

const EMPTY_STATUS: StatusResponse = { uptime: 0, repos: [] };

function statValue(loading: boolean, value: number | null): string {
  if (loading) {
    return '…';
  }
  return value === null ? '-' : String(value);
}

function repoCountValue(loading: boolean, active: number | null, archived: number | null): string {
  if (loading) {
    return '…';
  }
  if (active === null || archived === null) {
    return '-';
  }
  return `活跃 ${active} · 归档 ${archived}`;
}

export interface DashboardProps {
  client?: ApiClient;
}

export function Dashboard({ client = apiClient }: DashboardProps) {
  // Phase 8W §3.4：唯一一次 /api/repos?includeArchived=1 请求，活跃集合由同一份数据过滤得到
  const { repos: allRepos, loading: reposLoading, error: reposError } = useRepos({
    client,
    includeArchived: true,
  });
  const activeRepos = useMemo(
    () => allRepos.filter((repo) => !repo.archived),
    [allRepos],
  );
  const activeRepoIds = useMemo(() => activeRepos.map((repo) => repo.id), [activeRepos]);
  const { status, loading: statusLoading, error: statusError } = useStatus(client);
  const summaries = useMemo(
    () => mergeRepoSummaries(activeRepos, status ?? EMPTY_STATUS),
    [activeRepos, status],
  );
  // Phase 0 无全局事件端点：每活跃仓库取 5 条按 timestamp 合并（见 useGlobalTimeline 注释）
  const { events, loading: timelineLoading, error: timelineError } = useGlobalTimeline(
    client,
    activeRepos,
  );
  const repoNames = useMemo(
    () => Object.fromEntries(summaries.map((repo) => [repo.id, repo.name])),
    [summaries],
  );
  const repoKey = useMemo(
    () => allRepos.map((repo) => `${repo.id}:${repo.archived ? 1 : 0}`).join(','),
    [allRepos],
  );
  // 统计卡为挂载时快照（Dashboard 不接 SSE），仓库列表变化或手动刷新时重拉
  const {
    stats,
    loading: statsLoading,
    reload: reloadStats,
  } = useDashboardStats(client, {
    enabled: !reposLoading,
    repos: reposError ? null : allRepos,
    repoKey,
  });

  const loading = reposLoading || statusLoading;
  const error = reposError || statusError;

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>仓库概览</h1>
      {error ? (
        <div className={styles.error} role="alert">
          加载失败：{error}
        </div>
      ) : null}
      {loading ? (
        <div className={styles.loading}>加载中…</div>
      ) : (
        <>
          <section className={styles.statsSection} aria-label="事件统计">
            <div className={styles.statsHeader}>
              <h2 className={styles.sectionTitle}>事件统计</h2>
              <button type="button" className={styles.refreshButton} onClick={reloadStats}>
                刷新
              </button>
            </div>
            <div className={styles.stats}>
              <StatCard
                testId="stat-total"
                label="总事件"
                icon={<Activity aria-hidden="true" size={16} />}
                value={statValue(statsLoading, stats.total)}
              />
              <StatCard
                testId="stat-today"
                label="今日事件"
                icon={<Clock aria-hidden="true" size={16} />}
                value={statValue(statsLoading, stats.today)}
              />
              <StatCard
                testId="stat-file"
                label="文件事件"
                icon={<FileText aria-hidden="true" size={16} />}
                value={statValue(statsLoading, stats.file)}
              />
              <StatCard
                testId="stat-git"
                label="Git 事件"
                icon={<GitBranch aria-hidden="true" size={16} />}
                value={statValue(statsLoading, stats.git)}
              />
              <StatCard
                testId="stat-cloud"
                label="云端事件"
                icon={<Cloud aria-hidden="true" size={16} />}
                value={statValue(statsLoading, stats.cloud)}
              />
              <StatCard
                testId="stat-repos"
                label="仓库数"
                icon={<FolderGit2 aria-hidden="true" size={16} />}
                value={repoCountValue(statsLoading, stats.activeRepos, stats.archivedRepos)}
              />
            </div>
          </section>

          <OverviewCharts client={client} activeRepoIds={activeRepoIds} />

          <section aria-label="仓库列表">
            <div className={styles.cards}>
              {summaries.map((repo) => (
                <article key={repo.id} className={styles.card} data-testid={`repo-card-${repo.id}`}>
                  <header className={styles.cardHeader}>
                    <Link className={styles.cardTitle} to={`/repos/${repo.id}`}>
                      {repo.name}
                    </Link>
                  </header>
                  <div className={styles.cardMeta}>
                    <span className={styles.type}>{TYPE_LABELS[repo.type]}</span>
                    <SyncStatus
                      lastSyncedAt={repo.lastSyncedAt}
                      watcherState={repo.watcherState}
                      repoType={repo.type}
                    />
                  </div>
                  <div className={styles.cardPath}>{repo.path ?? repo.remoteUrl ?? '—'}</div>
                </article>
              ))}
            </div>
          </section>

          <section className={styles.timeline} aria-label="最近活动">
            <h2 className={styles.sectionTitle}>最近活动</h2>
            <EventList
              events={events}
              loading={timelineLoading}
              error={timelineError}
              emptyText="暂无活动"
              repoNames={repoNames}
            />
          </section>
        </>
      )}
    </div>
  );
}
