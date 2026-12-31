import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getOverviewStats } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useI18n } from '../i18n/LanguageContext';
import type { OverviewStats } from '../types';
import styles from '../styles/overviewCharts.module.css';

const DAY_OPTIONS = [7, 30, 90] as const;

const CATEGORY_KEYS: Array<'file' | 'git' | 'cloud' | 'task'> = ['file', 'git', 'cloud', 'task'];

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
  const { t } = useI18n();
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
    <section className={styles.section} aria-label={t('chart.section')}>
      <header className={styles.header}>
        <h2 className={styles.title}>{t('chart.section')}</h2>
        <div className={styles.days} role="group" aria-label={t('chart.daysGroup')}>
          {DAY_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              data-testid={`overview-days-${option}`}
              aria-pressed={days === option}
              className={days === option ? styles.dayActive : styles.day}
              onClick={() => setDays(option)}
            >
              {t('chart.lastDays', { days: option })}
            </button>
          ))}
        </div>
      </header>

      {loading ? (
        <div className={styles.state} data-testid="overview-loading">
          <div className={styles.skeleton} />
          <span>{t('common.loading')}</span>
        </div>
      ) : null}
      {error ? (
        <div className={styles.error} role="alert">
          {t('chart.loadError', { error })}
          <button type="button" onClick={() => setVersion((value) => value + 1)}>
            {t('common.retry')}
          </button>
        </div>
      ) : null}

      {!loading && !error && stats ? (
        <div className={styles.grid}>
          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>{t('chart.trendTitle')}</h3>
              <span className={styles.muted}>
                {t('chart.peak', { max: maxDaily, total: totalInWindow })}
              </span>
            </div>
            <div
              className={styles.trendBars}
              data-testid="trend-bars"
              role="img"
              aria-label={t('chart.trendAria', { days })}
            >
              {daily.map((item) => (
                <div
                  key={item.date}
                  className={styles.trendBar}
                  data-testid="trend-bar"
                  data-date={item.date}
                  data-count={item.count}
                  title={t('chart.barTitle', { date: item.date, count: item.count })}
                  style={{ height: `${Math.max(4, Math.round((item.count / Math.max(maxDaily, 1)) * 100))}%` }}
                />
              ))}
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>{t('chart.heatTitle')}</h3>
              <span className={styles.muted}>{t('chart.lessToMore')}</span>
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
                  title={t('chart.barTitle', { date: item.date, count: item.count })}
                />
              ))}
            </div>
            <div className={styles.legend}>
              <span>{t('chart.less')}</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <span key={level} className={styles.legendCell} data-level={level} />
              ))}
              <span>{t('chart.more')}</span>
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>{t('chart.distribution')}</h3>
              <span className={styles.muted}>{t('chart.totalEvents', { total: totals.total })}</span>
            </div>
            <div className={styles.categories}>
              {CATEGORY_KEYS.map((key) => {
                const label = t(`category.${key}`);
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
                      {t('chart.categoryValue', { count, percent })}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className={styles.panel}>
            <div className={styles.panelHeader}>
              <h3>{t('chart.topRepos')}</h3>
            </div>
            {topRepos.length === 0 ? (
              <div className={styles.muted}>{t('chart.noActivity')}</div>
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
