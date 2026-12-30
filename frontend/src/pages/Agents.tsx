import { useCallback, useEffect, useState } from 'react';
import type { ApiClient } from '../api/client';
import { getAgents } from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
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
          showToast('智能体检测已刷新', 'success');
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
          <h1 className={styles.title}>智能体面板</h1>
          <p className={styles.lead}>
            检测本机 PATH 中已安装的白名单 CLI 智能体（只探测不执行）；创建自动化时只能选择已检测到的智能体。
          </p>
        </div>
      </header>

      <section className={styles.summary} aria-label="检测结果摘要">
        <span data-testid="agents-summary">
          {loading ? '检测中…' : `已检测到 ${availableCount} / ${agents.length}`}
        </span>
        <button
          type="button"
          data-testid="agents-refresh"
          disabled={loading || refreshing}
          onClick={() => void detect(true)}
        >
          {refreshing ? '检测中…' : '刷新检测'}
        </button>
        {checkedAt ? (
          <span className={styles.muted} data-testid="agents-checked-at">
            检测时间：{checkedAt}
          </span>
        ) : null}
      </section>

      {error ? (
        <div className={styles.error} role="alert" data-testid="agents-error">
          检测失败：{error}
        </div>
      ) : null}
      {loading ? <div className={styles.state}>加载中…</div> : null}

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
                {agent.available ? '已安装' : '未检测到'}
              </span>
            </div>
            <p className={styles.status} data-testid={`agent-status-${agent.id}`}>
              {agent.available ? '已安装' : '未检测到'}
            </p>
            <dl className={styles.details}>
              <dt>可执行文件</dt>
              <dd data-testid={`agent-binary-${agent.id}`}>{agent.binary}</dd>
              <dt>解析路径</dt>
              <dd data-testid={`agent-path-${agent.id}`}>
                {agent.path ?? '未在 PATH 中找到可执行文件'}
              </dd>
            </dl>
          </article>
        ))}
      </div>
    </div>
  );
}
