import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getOverviewStats } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import type { OverviewStats } from '../types';
import styles from '../styles/overviewCharts.module.css';

const DAY_OPTIONS = [7, 30, 90] as const;

const CATEGORIES: Array<{ key: 'file' | 'git' | 'cloud' | 'task'; label: string }> = [
  { key: 'file', label: '文件' },
  { key: 'git', label: 'Git' },
  { key: 'cloud', label: '云端' },
  { key: 'task', label: '任务' },
];

function levelFor(count: number, max: number): number {
  if (max <= 0 || count <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export interface OverviewChartsProps {
  client?: ApiClient;
  /** 仅展示活跃仓库 Top 5（Dashboard 传入；不传则展示接口返回的全部 Top 仓库）。 */
  activeRepoIds?: string[];
}

export function OverviewCharts({ client = apiClient, activeRepoIds }: OverviewChartsProps) {
  const [days, setDays] = useState<number>(30);
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStats(await getOverviewStats(client, days));
    } catch (err: unknown) {
      setError(errorMessage(err));
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, [client, days, version]);

  useEffect(() => {
    void load();
  }, [load]);

  const daily = stats?.daily ?? [];
  const maxDaily = Math.max(0, ...daily.map((item) => item.count));
  const totalInWindow = daily.reduce((sum, item) => sum + item.count, 0);
  const totals = stats?.totals ?? { total: 0, file: 0, git: 0, cloud: 0, task: 0 };
  const topRepos = useMemo(() => {
    const list = stats?.topRepos ?? [];
    return activeRepoIds ? list.filter((item) => activeRepoIds.includes(item.repoId)) : list;
  }, [stats, activeRepoIds]);

  return (
    <section className={styles.section} aria-label="活动趋势">
      <header className={styles.header}>
        <h2 className={styles.title}>活动趋势</h2>
        <div className={styles.days} role="group" aria-label="统计天数">
          {DAY_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              data-testid={`overview-days-${option}`}
              aria-pressed={days === option}
              className={days === option ? styles.dayActive : styles.day}
              onClick={() => setDays(option)}
            >
              近 {option} 天
            </button>
          ))}
        </div>
      </header>

      {loading ? (
        <div className={styles.state} data-testid="overview-loading">
          <div className={styles.skeleton} />
          <span>加载中…</span>
        </div>
      ) : null}
      {error ? (
        <div className={styles.error} role="alert">
          活动趋势加载失败：{error}
          <button type="button" onClick={() => setVersion((value) => value + 1)}>
            重试
          </button>
        </div>
      ) : null}

      {!loading && !error && stats ? (
        <div className={styles.grid}>
          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>事件趋势</h3>
              <span className={styles.muted}>
                峰值 {maxDaily} · 窗口合计 {totalInWindow}
              </span>
            </div>
            <div
              className={styles.trendBars}
              data-testid="trend-bars"
              role="img"
              aria-label={`近 ${days} 天事件趋势`}
            >
              {daily.map((item) => (
                <div
                  key={item.date}
                  className={styles.trendBar}
                  data-testid="trend-bar"
                  data-date={item.date}
                  data-count={item.count}
                  title={`${item.date}：${item.count} 条`}
                  style={{ height: `${Math.max(4, Math.round((item.count / Math.max(maxDaily, 1)) * 100))}%` }}
                />
              ))}
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>活动热力</h3>
              <span className={styles.muted}>少 → 多</span>
            </div>
            <div className={styles.heatmap} data-testid="heatmap">
              {daily.map((item) => (
                <span
                  key={item.date}
                  className={styles.heatmapCell}
                  data-testid="heatmap-cell"
                  data-date={item.date}
                  data-count={item.count}
                  data-level={levelFor(item.count, maxDaily)}
                  title={`${item.date}：${item.count} 条`}
                />
              ))}
            </div>
            <div className={styles.legend}>
              <span>少</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <span key={level} className={styles.legendCell} data-level={level} />
              ))}
              <span>多</span>
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>事件分类分布</h3>
              <span className={styles.muted}>全库共 {totals.total} 条</span>
            </div>
            <div className={styles.categories}>
              {CATEGORIES.map(({ key, label }) => {
                const count = totals[key];
                const percent = totals.total > 0 ? Math.round((count / totals.total) * 100) : 0;
                return (
                  <div
                    key={key}
                    className={styles.categoryRow}
                    data-testid={`category-row-${key}`}
                  >
                    <span className={styles.categoryName}>{label}</span>
                    <div className={styles.categoryBar}>
                      <span style={{ width: `${percent}%` }} />
                    </div>
                    <span className={styles.categoryValue}>
                      {count}（{percent}%）
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>活跃仓库 Top 5</h3>
            </div>
            {topRepos.length === 0 ? (
              <div className={styles.muted}>暂无仓库活动</div>
            ) : (
              <ol className={styles.topRepos} data-testid="top-repos">
                {topRepos.map((item) => (
                  <li
                    key={item.repoId}
                    className={styles.topRepo}
                    data-testid={`top-repo-${item.repoId}`}
                  >
                    <span>{item.name}</span>
                    <strong>{item.count}</strong>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
