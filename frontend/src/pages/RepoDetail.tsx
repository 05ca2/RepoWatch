import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import { getMirrorStatus, syncMirror } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { EventList } from '../components/EventList';
import { FilePreview } from '../components/FilePreview';
import { FileTree } from '../components/FileTree';
import { SyncStatus } from '../components/SyncStatus';
import { useEventStream } from '../hooks/useEventStream';
import type { EventStreamFilter } from '../hooks/useEventStream';
import { useEvents } from '../hooks/useEvents';
import { useRepos } from '../hooks/useRepos';
import { useStatus } from '../hooks/useStatus';
import type {
  EventAction,
  EventCategory,
  EventQuery,
  FileEntry,
  MirrorInfo,
  MirrorStatus,
  StatusResponse,
} from '../types';
import { ACTION_LABELS, CATEGORY_LABELS, EVENT_ACTIONS, formatDateTime } from '../utils/format';
import { mergeRepoSummaries } from '../viewModel';
import styles from '../styles/repoDetail.module.css';

const MIRROR_STATUS_LABELS: Record<MirrorStatus, string> = {
  syncing: '镜像同步中',
  ready: '镜像就绪',
  error: '镜像同步失败',
};

const EMPTY_STATUS: StatusResponse = { uptime: 0, repos: [] };

function localInputToIso(value: string): string | undefined {
  if (!value) {
    return undefined;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export interface RepoDetailProps {
  client?: ApiClient;
}

export function RepoDetail({ client = apiClient }: RepoDetailProps) {
  const params = useParams<{ id: string }>();
  const repoId = params.id ?? '';

  const { repos, loading: reposLoading, error: reposError } = useRepos({
    client,
    includeArchived: true,
  });
  const { status, loading: statusLoading, error: statusError } = useStatus(client);
  const summaries = useMemo(
    () => mergeRepoSummaries(repos, status ?? EMPTY_STATUS),
    [repos, status],
  );
  const repo = useMemo(
    () => summaries.find((item) => item.id === repoId) ?? null,
    [summaries, repoId],
  );
  const repoLoading = reposLoading || statusLoading;
  const repoError =
    reposError ||
    statusError ||
    (!repoId ? '缺少仓库 ID' : !repoLoading && !repo ? '仓库不存在' : null);

  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  useEffect(() => {
    if (repo) {
      setLastSyncedAt(repo.lastSyncedAt);
    }
  }, [repo]);

  const isCloudRepo = repo?.type === 'github' || repo?.type === 'gitlab';
  const [mirror, setMirror] = useState<MirrorInfo | null>(null);
  const [mirrorError, setMirrorError] = useState<string | null>(null);
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const [mirrorVersion, setMirrorVersion] = useState(0);

  useEffect(() => {
    if (!isCloudRepo) {
      setMirror(null);
      setMirrorError(null);
      return;
    }
    let cancelled = false;
    setMirrorError(null);
    getMirrorStatus(client, repoId)
      .then((info) => {
        if (cancelled) return;
        setMirror(info);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setMirror(null);
        setMirrorError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [client, repoId, isCloudRepo, mirrorVersion]);

  async function handleSyncMirror() {
    if (mirrorBusy) {
      return;
    }
    setMirrorBusy(true);
    try {
      await syncMirror(client, repoId);
      setMirrorVersion((value) => value + 1);
    } catch (err: unknown) {
      setMirrorError(errorMessage(err));
    } finally {
      setMirrorBusy(false);
    }
  }

  const [category, setCategory] = useState<'' | EventCategory>('');
  const [action, setAction] = useState<'' | EventAction>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const query = useMemo<EventQuery>(() => {
    const result: EventQuery = { page, pageSize };
    if (category) result.category = category;
    if (action) result.action = action;
    const fromIso = localInputToIso(from);
    if (fromIso) result.from = fromIso;
    const toIso = localInputToIso(to);
    if (toIso) result.to = toIso;
    if (q.trim()) result.q = q.trim();
    return result;
  }, [category, action, from, to, q, page, pageSize]);

  const {
    events,
    total,
    loading: loadingEvents,
    error: eventsError,
    reload: reloadEvents,
    prependEvent,
  } = useEvents(client, repoId, query);

  const streamFilter = useMemo<EventStreamFilter>(
    () => ({
      repoId,
      category,
      action,
      from: query.from,
      to: query.to,
      q: q.trim() || undefined,
    }),
    [repoId, category, action, query.from, query.to, q],
  );

  const { newEventCount, streamState, resetNewEventCount } = useEventStream({
    filter: streamFilter,
    page,
    onInsert: (event) => {
      prependEvent(event);
      setLastSyncedAt(event.timestamp);
    },
  });

  useEffect(() => {
    resetNewEventCount();
  }, [category, action, from, to, q, page, pageSize, resetNewEventCount]);

  const [selectedFile, setSelectedFile] = useState<FileEntry | null>(null);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Link className={styles.back} to="/">
          ← 返回概览
        </Link>
      </div>

      <header className={styles.repoHeader}>
        <h1 className={styles.title}>{repo ? repo.name : repoId || '仓库详情'}</h1>
        <div className={styles.repoMeta}>
          {repo ? <span>{repo.type}</span> : null}
          <SyncStatus
            lastSyncedAt={lastSyncedAt ?? repo?.lastSyncedAt ?? null}
            watcherState={repo?.watcherState}
            repoType={repo?.type}
          />
          {isCloudRepo ? (
            <span className={styles.mirrorStatus}>
              <span
                className={styles.mirrorBadge}
                data-state={mirror?.status ?? 'loading'}
                data-testid="mirror-status"
              >
                {mirror
                  ? MIRROR_STATUS_LABELS[mirror.status]
                  : mirrorError
                    ? '镜像状态获取失败'
                    : '镜像状态加载中…'}
              </span>
              <span className={styles.mirrorSynced} data-testid="mirror-last-synced">
                镜像同步时间：{formatDateTime(mirror?.lastSyncedAt ?? null)}
              </span>
              <button
                type="button"
                className={styles.mirrorSyncButton}
                data-testid="mirror-sync-button"
                disabled={mirrorBusy}
                onClick={() => void handleSyncMirror()}
              >
                {mirrorBusy ? '同步中…' : '立即同步'}
              </button>
              {mirror?.status === 'error' ? (
                <span className={styles.mirrorError} role="alert" data-testid="mirror-error">
                  {mirror.message ?? '镜像同步失败'}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
        <span className={styles.streamState} data-testid="stream-state">
          {streamState === 'open'
            ? '实时连接正常'
            : streamState === 'error'
              ? '实时连接已断开，自动重连中…'
              : '实时连接中…'}
        </span>
      </header>

      {repoError ? (
        <div className={styles.error} role="alert">
          加载失败：{repoError}
        </div>
      ) : null}

      <section className={styles.eventsSection} aria-label="事件流">
        <h2 className={styles.sectionTitle}>事件流</h2>
        <div className={styles.filters}>
          <div className={styles.field}>
            <label htmlFor="filter-category">分类</label>
            <select
              id="filter-category"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value as '' | EventCategory);
                setPage(1);
              }}
            >
              <option value="">全部</option>
              <option value="file">{CATEGORY_LABELS.file}</option>
              <option value="git">{CATEGORY_LABELS.git}</option>
              <option value="cloud">{CATEGORY_LABELS.cloud}</option>
              <option value="task">{CATEGORY_LABELS.task}</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-action">动作</label>
            <select
              id="filter-action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value as '' | EventAction);
                setPage(1);
              }}
            >
              <option value="">全部</option>
              {EVENT_ACTIONS.map((item) => (
                <option key={item} value={item}>
                  {ACTION_LABELS[item]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-from">开始时间</label>
            <input
              id="filter-from"
              type="datetime-local"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-to">结束时间</label>
            <input
              id="filter-to"
              type="datetime-local"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-search">文件路径搜索</label>
            <input
              id="filter-search"
              type="search"
              placeholder="按 filePath 子串搜索"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-page-size">每页条数</label>
            <select
              id="filter-page-size"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={20}>20</option>
            </select>
          </div>
        </div>

        {newEventCount > 0 ? (
          <div className={styles.newEvents} data-testid="new-events-hint" role="status">
            有 {newEventCount} 条新事件
            <button
              type="button"
              onClick={() => {
                resetNewEventCount();
                if (page !== 1) {
                  setPage(1);
                } else {
                  reloadEvents();
                }
              }}
            >
              查看最新
            </button>
          </div>
        ) : null}

        <EventList
          events={events}
          loading={loadingEvents}
          error={eventsError}
          repoNames={repo ? { [repo.id]: repo.name } : undefined}
        />

        <div className={styles.pagination}>
          <button type="button" disabled={page <= 1} onClick={() => setPage((prev) => prev - 1)}>
            上一页
          </button>
          <span>
            第 {page} / {totalPages} 页（共 {total} 条）
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((prev) => prev + 1)}
          >
            下一页
          </button>
        </div>
      </section>

      <section className={styles.filesSection} aria-label="文件浏览器">
        <h2 className={styles.sectionTitle}>文件浏览器</h2>
        {isCloudRepo && (mirror?.status === 'syncing' || mirror?.status === 'error') ? (
          <div className={styles.mirrorNotice} role="status" data-testid="mirror-file-notice">
            {mirror.status === 'syncing'
              ? '镜像同步中，文件列表暂不可用，请稍后再试'
              : mirror.message ?? '镜像同步失败，文件暂不可用'}
          </div>
        ) : null}
        <div className={styles.browser}>
          <div className={styles.treePane}>
            <FileTree
              repoId={repoId}
              client={client}
              onSelect={setSelectedFile}
              selectedPath={selectedFile?.path}
            />
          </div>
          <div className={styles.previewPane}>
            <FilePreview
              repoId={repoId}
              client={client}
              entry={selectedFile}
              isGit={repo?.isGit ?? false}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
