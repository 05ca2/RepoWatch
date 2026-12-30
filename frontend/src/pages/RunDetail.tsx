import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import { cancelTaskRun, getTaskRunDetail } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useToast } from '../toast/ToastContext';
import { RUN_STATUS_LABELS, TRIGGER_LABELS, formatDateTime, shortHash } from '../utils/format';
import styles from '../styles/runDetail.module.css';

export interface RunDetailProps {
  client?: ApiClient;
}

function formatDuration(startedAt: string, finishedAt: string): string {
  const seconds = Math.max(
    0,
    Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000),
  );
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes} 分 ${rest} 秒`;
}

export function RunDetail({ client = apiClient }: RunDetailProps) {
  const { showToast } = useToast();
  const { taskId = '', runId = '' } = useParams();
  const [run, setRun] = useState<Awaited<ReturnType<typeof getTaskRunDetail>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getTaskRunDetail(client, taskId, runId)
      .then((detail) => {
        if (cancelled) return;
        setRun(detail);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRun(null);
        setLoadError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, taskId, runId, reloadTick]);

  async function handleCopy() {
    if (!run || run.log === '') {
      return;
    }
    setCopyError(false);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(run.log);
      setCopied(true);
    } catch {
      setCopyError(true);
    }
  }

  async function handleCancel() {
    setCancelling(true);
    setActionError(null);
    try {
      await cancelTaskRun(client, taskId, runId);
      setReloadTick((value) => value + 1);
      showToast('已取消运行', 'success');
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setCancelling(false);
    }
  }

  const backLink = <Link to="/automation/console">返回总控制台</Link>;

  return (
    <div className={styles.page} data-testid="run-detail-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>运行详情</h1>
          <p className={styles.lead}>{backLink}</p>
        </div>
        {run ? (
          <div className={styles.headMeta}>
            <span className={styles.taskName} data-testid="run-detail-task-name">
              {run.taskName}
            </span>
            <span className={styles.statusBadge} data-testid="run-detail-status" data-status={run.status}>
              {RUN_STATUS_LABELS[run.status]}
            </span>
          </div>
        ) : null}
      </header>

      {loading ? <div className={styles.state}>加载中…</div> : null}

      {!loading && loadError ? (
        <div className={styles.error} role="alert" data-testid="run-detail-load-error">
          <p>{loadError}</p>
          <div className={styles.errorActions}>
            <button
              type="button"
              data-testid="run-detail-retry"
              onClick={() => setReloadTick((value) => value + 1)}
            >
              重试
            </button>
          </div>
        </div>
      ) : null}

      {!loading && run ? (
        <>
          <section className={styles.card} aria-label="运行元信息">
            <div className={styles.metaGrid} data-testid="run-detail-meta">
              <span>触发：{TRIGGER_LABELS[run.trigger]}</span>
              <span>开始：{formatDateTime(run.startedAt)}</span>
              <span>结束：{run.finishedAt ? formatDateTime(run.finishedAt) : '—'}</span>
              <span>
                耗时：{run.finishedAt ? formatDuration(run.startedAt, run.finishedAt) : '—'}
              </span>
              <span>退出码：{run.exitCode !== null ? run.exitCode : '—'}</span>
              <span>提交：{run.commitHash ? `${shortHash(run.commitHash)}…` : '—'}</span>
              <span className={styles.mono}>任务 ID：{run.taskId}</span>
              <span className={styles.mono}>运行 ID：{run.id}</span>
            </div>
            {run.error ? (
              <p className={styles.runError} data-testid="run-detail-error">
                {run.error}
              </p>
            ) : null}
            {run.status === 'running' ? (
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.danger}
                  data-testid="run-detail-cancel"
                  disabled={cancelling}
                  onClick={() => void handleCancel()}
                >
                  {cancelling ? '取消中…' : '取消运行'}
                </button>
              </div>
            ) : null}
            {actionError ? (
              <div className={styles.error} role="alert" data-testid="run-detail-action-error">
                {actionError}
              </div>
            ) : null}
          </section>

          <section className={styles.card} aria-label="运行日志">
            <div className={styles.logHeader}>
              <h2 className={styles.sectionTitle}>日志</h2>
              <div className={styles.logActions}>
                <button
                  type="button"
                  data-testid="run-detail-copy"
                  disabled={run.log === ''}
                  onClick={() => void handleCopy()}
                >
                  {copied ? '已复制' : '复制日志'}
                </button>
                <button
                  type="button"
                  data-testid="run-detail-refresh"
                  onClick={() => setReloadTick((value) => value + 1)}
                >
                  刷新
                </button>
              </div>
            </div>
            {run.logTruncated ? (
              <p className={styles.truncatedHint} data-testid="run-detail-truncated">
                日志较长，仅显示末尾 200,000 字符
              </p>
            ) : null}
            {copyError ? (
              <p className={styles.copyError} data-testid="run-detail-copy-error">
                复制失败，请手动复制
              </p>
            ) : null}
            <pre className={styles.log} data-testid="run-detail-log">
              {run.log || '（无日志）'}
            </pre>
          </section>
        </>
      ) : null}
    </div>
  );
}
