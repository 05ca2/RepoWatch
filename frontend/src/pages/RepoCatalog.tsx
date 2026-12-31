import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import { apiClient } from '../api/instance';
import { useI18n } from '../i18n/LanguageContext';
import { StatusBadge } from '../components/StatusBadge';
import { useRepos } from '../hooks/useRepos';
import { useStatus } from '../hooks/useStatus';
import type { StatusResponse } from '../types';
import { formatDateTime } from '../utils/format';
import { mergeRepoSummaries } from '../viewModel';
import styles from '../styles/repoCatalog.module.css';

const EMPTY_STATUS: StatusResponse = { uptime: 0, repos: [] };

const STATUS_OPTIONS: Array<{ value: 'all' | 'active' | 'archived'; labelKey: string }> = [
  { value: 'all', labelKey: 'catalog.all' },
  { value: 'active', labelKey: 'catalog.active' },
  { value: 'archived', labelKey: 'catalog.archived' },
];

const WATCHER_OPTIONS: Array<{ value: 'all' | 'running' | 'stopped' | 'error'; labelKey: string }> = [
  { value: 'all', labelKey: 'catalog.all' },
  { value: 'running', labelKey: 'catalog.running' },
  { value: 'stopped', labelKey: 'catalog.stopped' },
  { value: 'error', labelKey: 'catalog.error' },
];

const TYPE_OPTIONS: Array<{ value: 'all' | 'local' | 'github' | 'gitlab'; labelKey: string }> = [
  { value: 'all', labelKey: 'catalog.all' },
  ...(['local', 'github', 'gitlab'] as const).map((value) => ({
    value,
    labelKey: value === 'local' ? 'common.local' : value,
  })),
];

const SORT_OPTIONS: Array<{ value: SortOrder; labelKey: string }> = [
  { value: 'default', labelKey: 'catalog.sortDefault' },
  { value: 'name-asc', labelKey: 'catalog.sortNameAsc' },
  { value: 'name-desc', labelKey: 'catalog.sortNameDesc' },
  { value: 'time-asc', labelKey: 'catalog.sortTimeAsc' },
  { value: 'time-desc', labelKey: 'catalog.sortTimeDesc' },
];

type StatusFilter = 'all' | 'active' | 'archived';
type WatcherFilter = 'all' | 'running' | 'stopped' | 'error';
type TypeFilter = 'all' | 'local' | 'github' | 'gitlab';
type SortOrder = 'default' | 'name-asc' | 'name-desc' | 'time-asc' | 'time-desc';

export interface RepoCatalogProps {
  client?: ApiClient;
}

export function RepoCatalog({ client = apiClient }: RepoCatalogProps) {
  const { t } = useI18n();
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
          <h1 className={styles.title}>{t('catalog.title')}</h1>
          <p className={styles.lead}>{t('catalog.lead')}</p>
        </div>
        <button type="button" onClick={handleRefresh}>
          {t('common.refresh')}
        </button>
      </header>

      <div className={styles.stats} aria-label={t('catalog.stats')}>
        <span>{t('catalog.statsAll', { count: summaries.length })}</span>
        <span>{t('catalog.statsActive', { count: activeCount })}</span>
        <span>{t('catalog.statsArchived', { count: archivedCount })}</span>
      </div>

      <div className={styles.controls} data-testid="catalog-controls">
        <div className={styles.filterGroup} role="group" aria-label={t('catalog.filterState')}>
          {STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={statusFilter === option.value}
              data-testid={`catalog-filter-status-${option.value}`}
              className={statusFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setStatusFilter(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
        <div className={styles.filterGroup} role="group" aria-label={t('catalog.filterRuntime')}>
          {WATCHER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={watcherFilter === option.value}
              data-testid={`catalog-filter-watcher-${option.value}`}
              className={watcherFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setWatcherFilter(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
        <div className={styles.filterGroup} role="group" aria-label={t('catalog.filterType')}>
          {TYPE_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={typeFilter === option.value}
              data-testid={`catalog-filter-type-${option.value}`}
              className={typeFilter === option.value ? styles.filterActive : styles.filter}
              onClick={() => setTypeFilter(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
        <div className={styles.sortField}>
          <span>{t('catalog.sortLabel')}</span>
          <span className={styles.sortHint}>{t('catalog.sortHint')}</span>
          <select
            data-testid="catalog-sort"
            aria-label={t('catalog.sortLabel')}
            value={sort}
            onChange={(event) => setSort(event.target.value as SortOrder)}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </div>
        <span className={styles.count} data-testid="catalog-count">
          {t('catalog.showing', { shown: filteredSorted.length, total: summaries.length })}
        </span>
        {hasActiveFilters ? (
          <button
            type="button"
            className={styles.reset}
            data-testid="catalog-reset-filters"
            onClick={resetFilters}
          >
            {t('catalog.reset')}
          </button>
        ) : null}
      </div>

      {error ? (
        <div className={styles.error} role="alert" data-testid="repo-catalog-error">
          {t('common.loadFailed', { error })}
        </div>
      ) : null}
      {loading ? <div className={styles.state}>{t('common.loading')}</div> : null}
      {!loading && !error && summaries.length === 0 ? (
        <div className={styles.state}>{t('catalog.empty')}</div>
      ) : null}
      {!loading && !error && summaries.length > 0 && filteredSorted.length === 0 ? (
        <div className={styles.state} data-testid="catalog-empty-filtered">
          {t('catalog.noMatch')}
        </div>
      ) : null}

      <ul className={styles.list} data-testid="catalog-list">
        {filteredSorted.map((repo) => (
          <li key={repo.id} className={styles.item} data-testid={`catalog-repo-${repo.id}`}>
            <div className={styles.itemHeader}>
              <Link to={`/repos/${repo.id}`} className={styles.name}>
                {repo.name}
              </Link>
              <span className={styles.type}>{repo.type === 'local' ? t('common.local') : repo.type === 'github' ? 'GitHub' : 'GitLab'}</span>
              <StatusBadge state={repo.watcherState} />
              {repo.archived ? (
                <span className={styles.archived} data-testid={`catalog-archived-${repo.id}`}>
                  {t('common.archived')}
                </span>
              ) : (
                <span className={styles.active}>{t('common.active')}</span>
              )}
            </div>
            <div className={styles.meta}>
              <span className={styles.location}>
                {repo.type === 'local' ? repo.path : repo.remoteUrl}
              </span>
              <span>{t('common.lastSync', { time: formatDateTime(repo.lastSyncedAt) })}</span>
              {repo.type !== 'local' ? <span className={styles.cloud}>{t('common.cloudPoll')}</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
