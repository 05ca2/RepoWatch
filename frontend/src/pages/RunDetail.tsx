import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import { cancelTaskRun, getTaskRunDetail } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useI18n } from '../i18n/LanguageContext';
import { tr } from '../i18n/translate';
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
    return tr('run.durationSeconds', { seconds });
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return tr('run.durationMinutes', { minutes, seconds: rest });
}

export function RunDetail({ client = apiClient }: RunDetailProps) {
  const { t } = useI18n();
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
      showToast(t('run.toastCancelled'), 'success');
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setCancelling(false);
    }
  }

  const backLink = <Link to="/automation/console">{t('run.back')}</Link>;

  return (
    <div className={styles.page} data-testid="run-detail-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t('run.title')}</h1>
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

      {loading ? <div className={styles.state}>{t('common.loading')}</div> : null}

      {!loading && loadError ? (
        <div className={styles.error} role="alert" data-testid="run-detail-load-error">
          <p>{loadError}</p>
          <div className={styles.errorActions}>
            <button
              type="button"
              data-testid="run-detail-retry"
              onClick={() => setReloadTick((value) => value + 1)}
            >
              {t('common.retry')}
            </button>
          </div>
        </div>
      ) : null}

      {!loading && run ? (
        <>
          <section className={styles.card} aria-label={t('run.meta')}>
            <div className={styles.metaGrid} data-testid="run-detail-meta">
              <span>{t('run.trigger', { trigger: TRIGGER_LABELS[run.trigger] })}</span>
              <span>{t('run.start', { time: formatDateTime(run.startedAt) })}</span>
              <span>{t('run.end', { time: run.finishedAt ? formatDateTime(run.finishedAt) : '—' })}</span>
              <span>
                {t('run.duration', { duration: run.finishedAt ? formatDuration(run.startedAt, run.finishedAt) : '—' })}
              </span>
              <span>{t('run.exitCode', { code: run.exitCode !== null ? run.exitCode : '—' })}</span>
              <span>{t('run.commit', { hash: run.commitHash ? `${shortHash(run.commitHash)}…` : '—' })}</span>
              <span className={styles.mono}>{t('run.taskId', { id: run.taskId })}</span>
              <span className={styles.mono}>{t('run.runId', { id: run.id })}</span>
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
                  {cancelling ? t('run.cancelling') : t('run.cancel')}
                </button>
              </div>
            ) : null}
            {actionError ? (
              <div className={styles.error} role="alert" data-testid="run-detail-action-error">
                {actionError}
              </div>
            ) : null}
          </section>

          <section className={styles.card} aria-label={t('run.logs')}>
            <div className={styles.logHeader}>
              <h2 className={styles.sectionTitle}>{t('run.logsTitle')}</h2>
              <div className={styles.logActions}>
                <button
                  type="button"
                  data-testid="run-detail-copy"
                  disabled={run.log === ''}
                  onClick={() => void handleCopy()}
                >
                  {copied ? t('common.copied') : t('run.copyLogs')}
                </button>
                <button
                  type="button"
                  data-testid="run-detail-refresh"
                  onClick={() => setReloadTick((value) => value + 1)}
                >
                  {t('run.refresh')}
                </button>
              </div>
            </div>
            {run.logTruncated ? (
              <p className={styles.truncatedHint} data-testid="run-detail-truncated">
                {t('run.truncated')}
              </p>
            ) : null}
            {copyError ? (
              <p className={styles.copyError} data-testid="run-detail-copy-error">
                {t('common.copyFailed')}
              </p>
            ) : null}
            <pre className={styles.log} data-testid="run-detail-log">
              {run.log || t('common.noLog')}
            </pre>
          </section>
        </>
      ) : null}
    </div>
  );
}
