import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getAgents } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useI18n } from '../i18n/LanguageContext';
import { useToast } from '../toast/ToastContext';
import type { TaskAgentInfo } from '../types';
import styles from '../styles/agents.module.css';

function formatCheckedAt(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export interface AgentsProps {
  client?: ApiClient;
}

export function Agents({ client = apiClient }: AgentsProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [agents, setAgents] = useState<TaskAgentInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const detect = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const list = await getAgents(client);
        setAgents(list);
        setCheckedAt(formatCheckedAt(new Date()));
        if (isRefresh) {
          showToast(t('agents.toastRefreshed'), 'success');
        }
      } catch (err: unknown) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [client, showToast],
  );

  useEffect(() => {
    void detect();
  }, [detect]);

  const availableCount = agents.filter((item) => item.available).length;

  return (
    <div className={styles.page} data-testid="agents-page">
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{t('agents.title')}</h1>
          <p className={styles.lead}>
            {t('agents.lead')}
          </p>
        </div>
      </header>

      <section className={styles.summary} aria-label={t('agents.summary')}>
        <span data-testid="agents-summary">
          {loading ? t('agents.detecting') : t('agents.detected', { available: availableCount, total: agents.length })}
        </span>
        <button
          type="button"
          data-testid="agents-refresh"
          disabled={loading || refreshing}
          onClick={() => void detect(true)}
        >
          {refreshing ? t('agents.detecting') : t('agents.refresh')}
        </button>
        {checkedAt ? (
          <span className={styles.muted} data-testid="agents-checked-at">
            {t('agents.checkedAt', { time: checkedAt })}
          </span>
        ) : null}
      </section>

      {error ? (
        <div className={styles.error} role="alert" data-testid="agents-error">
          {t('agents.detectFailed', { error })}
        </div>
      ) : null}
      {loading ? <div className={styles.state}>{t('common.loading')}</div> : null}

      <div className={styles.grid}>
        {agents.map((agent) => (
          <article
            key={agent.id}
            className={styles.card}
            data-testid={`agent-card-${agent.id}`}
            data-available={agent.available ? 'true' : 'false'}
          >
            <div className={styles.cardHeader}>
              <h2 className={styles.cardTitle}>{agent.label}</h2>
              <span
                className={styles.badge}
                data-available={agent.available ? 'true' : 'false'}
              >
                {agent.available ? t('agents.installed') : t('agents.notDetected')}
              </span>
            </div>
            <p className={styles.status} data-testid={`agent-status-${agent.id}`}>
              {agent.available ? t('agents.installed') : t('agents.notDetected')}
            </p>
            <dl className={styles.details}>
              <dt>{t('agents.binary')}</dt>
              <dd data-testid={`agent-binary-${agent.id}`}>{agent.binary}</dd>
              <dt>{t('agents.path')}</dt>
              <dd data-testid={`agent-path-${agent.id}`}>
                {agent.path ?? t('agents.noBinary')}
              </dd>
            </dl>
          </article>
        ))}
      </div>
    </div>
  );
}
