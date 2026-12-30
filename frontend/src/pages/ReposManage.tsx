import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiClient } from '../api/client';
import {
  clearWebhookDeliveries,
  deleteCredential,
  deleteRepo,
  getWebhookConfig,
  getWebhookDeliveries,
  listCloudRepos,
  listCredentials,
  registerCloudRepo,
  registerLocalRepo,
  rotateWebhookSecret,
  saveCredential,
  scanRepos,
} from '../api/endpoints';
import { errorMessage } from '../api/errors';
import { apiClient } from '../api/instance';
import { useRepos } from '../hooks/useRepos';
import { useToast } from '../toast/ToastContext';
import type {
  CloudCredentialMeta,
  CloudRepo,
  ScanResult,
  WebhookConfig,
  WebhookDelivery,
} from '../types';
import { formatDateTime } from '../utils/format';
import styles from '../styles/reposManage.module.css';

const DELIVERY_OUTCOME_LABELS: Record<WebhookDelivery['outcome'], string> = {
  accepted: '已接收',
  ignored: '已忽略',
  unmatched: '未匹配仓库',
  invalid_signature: '签名无效',
  invalid_payload: '请求体无效',
  secret_unconfigured: '密钥未配置',
};

const DELIVERY_PLATFORM_LABELS: Record<WebhookDelivery['platform'], string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
};

export interface ReposManageProps {
  client?: ApiClient;
}

export function ReposManage({ client = apiClient }: ReposManageProps) {
  const { showToast } = useToast();
  const { repos, loading: reposLoading, error: reposError, reload: reloadRepos } = useRepos({
    client,
    includeArchived: true,
  });

  const [localPath, setLocalPath] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localBusy, setLocalBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [platform, setPlatform] = useState<'github' | 'gitlab'>('github');
  const [token, setToken] = useState('');
  const [credentials, setCredentials] = useState<CloudCredentialMeta[]>([]);
  const [credentialsError, setCredentialsError] = useState<string | null>(null);
  const [credentialBusy, setCredentialBusy] = useState(false);

  const [cloudRepos, setCloudRepos] = useState<CloudRepo[]>([]);
  const [selectedCloudIds, setSelectedCloudIds] = useState<Set<string>>(new Set());
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudVersion, setCloudVersion] = useState(0);

  const [webhookConfig, setWebhookConfig] = useState<WebhookConfig | null>(null);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [webhookBusy, setWebhookBusy] = useState(false);
  // 一次性明文密钥仅存组件内存，不落 localStorage、不打日志。
  const [webhookSecret, setWebhookSecret] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [deliveries, setDeliveries] = useState<WebhookDelivery[] | null>(null);
  const [deliveriesLoading, setDeliveriesLoading] = useState(true);
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null);
  const [deliveriesClearing, setDeliveriesClearing] = useState(false);

  const refreshDeliveries = useCallback(async () => {
    setDeliveriesLoading(true);
    try {
      const list = await getWebhookDeliveries(client, { limit: 20 });
      setDeliveries(list.items);
      setDeliveriesError(null);
    } catch (err: unknown) {
      setDeliveriesError(errorMessage(err));
    } finally {
      setDeliveriesLoading(false);
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    getWebhookDeliveries(client, { limit: 20 })
      .then((list) => {
        if (cancelled) return;
        setDeliveries(list.items);
        setDeliveriesError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setDeliveriesError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setDeliveriesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  async function handleClearDeliveries() {
    setDeliveriesClearing(true);
    setDeliveriesError(null);
    try {
      await clearWebhookDeliveries(client);
      setDeliveries([]);
      showToast('已清空投递历史', 'success');
    } catch (err: unknown) {
      setDeliveriesError(errorMessage(err));
    } finally {
      setDeliveriesClearing(false);
    }
  }

  const refreshCredentials = useCallback(async () => {
    try {
      const list = await listCredentials(client);
      setCredentials(list);
      setCredentialsError(null);
      return list;
    } catch (err: unknown) {
      setCredentialsError(errorMessage(err));
      return [];
    }
  }, [client]);

  useEffect(() => {
    let cancelled = false;
    listCredentials(client)
      .then((list) => {
        if (cancelled) return;
        setCredentials(list);
        setCredentialsError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setCredentialsError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const activeCredential = credentials.find((item) => item.platform === platform) ?? null;
  const activeCredentialId = activeCredential?.id ?? null;

  useEffect(() => {
    setSelectedCloudIds(new Set());
    if (!activeCredentialId) {
      setCloudRepos([]);
      setCloudError(null);
      setCloudBusy(false);
      return;
    }
    let cancelled = false;
    setCloudBusy(true);
    listCloudRepos(client, platform)
      .then((list) => {
        if (cancelled) return;
        setCloudRepos([...list].sort((a, b) => a.name.localeCompare(b.name)));
        setCloudError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setCloudRepos([]);
        setCloudError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setCloudBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, platform, activeCredentialId, cloudVersion]);

  async function handleRegisterLocal() {
    if (!localPath.trim()) {
      setLocalError('请输入本地绝对路径');
      return;
    }
    setLocalBusy(true);
    try {
      await registerLocalRepo(client, localPath.trim());
      setLocalError(null);
      reloadRepos();
    } catch (err: unknown) {
      setLocalError(errorMessage(err));
    } finally {
      setLocalBusy(false);
    }
  }

  async function handleScan() {
    if (!localPath.trim()) {
      setLocalError('请输入本地绝对路径');
      return;
    }
    setLocalBusy(true);
    try {
      const result = await scanRepos(client, localPath.trim());
      setScanResult(result);
      setLocalError(null);
      reloadRepos();
    } catch (err: unknown) {
      setLocalError(errorMessage(err));
    } finally {
      setLocalBusy(false);
    }
  }

  async function handleSaveCredential(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token.trim()) {
      setCredentialsError('请输入访问令牌');
      return;
    }
    setCredentialBusy(true);
    try {
      await saveCredential(client, platform, token);
      setToken('');
      setCredentialsError(null);
      await refreshCredentials();
    } catch (err: unknown) {
      setCredentialsError(errorMessage(err));
    } finally {
      setCredentialBusy(false);
    }
  }

  async function handleDeleteCredential(credential: CloudCredentialMeta) {
    try {
      await deleteCredential(client, credential.id);
      await refreshCredentials();
    } catch (err: unknown) {
      setCredentialsError(errorMessage(err));
    }
  }

  function toggleCloudRepo(id: string) {
    setSelectedCloudIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleAddCloudRepos() {
    if (!activeCredential || selectedCloudIds.size === 0) {
      return;
    }
    setCloudBusy(true);
    try {
      for (const repo of cloudRepos) {
        if (selectedCloudIds.has(repo.id)) {
          await registerCloudRepo(client, platform, repo.url, activeCredential.id);
        }
      }
      setSelectedCloudIds(new Set());
      setCloudError(null);
      reloadRepos();
    } catch (err: unknown) {
      setCloudError(errorMessage(err));
      reloadRepos();
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleDeleteRepo(id: string) {
    try {
      await deleteRepo(client, id);
      setActionError(null);
      reloadRepos();
    } catch (err: unknown) {
      setActionError(errorMessage(err));
    }
  }

  useEffect(() => {
    let cancelled = false;
    getWebhookConfig(client)
      .then((config) => {
        if (cancelled) return;
        setWebhookConfig(config);
        setWebhookError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setWebhookError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  async function handleCopy(field: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
    } catch {
      setWebhookError('复制失败，请手动复制');
    }
  }

  async function handleRotateWebhookSecret() {
    setWebhookBusy(true);
    try {
      const result = await rotateWebhookSecret(client);
      setWebhookSecret(result.secret);
      setCopiedField(null);
      setWebhookError(null);
      setWebhookConfig((prev) => (prev ? { ...prev, secretConfigured: true } : prev));
    } catch (err: unknown) {
      setWebhookError(errorMessage(err));
    } finally {
      setWebhookBusy(false);
    }
  }

  const activeRepos = repos.filter((repo) => !repo.archived);
  const archivedRepos = repos.filter((repo) => repo.archived);

  function isCloudRegistered(cloudRepo: CloudRepo): boolean {
    return repos.some(
      (repo) =>
        !repo.archived &&
        repo.type === platform &&
        (repo.cloudId === cloudRepo.id ||
          repo.remoteUrl === cloudRepo.url ||
          repo.name === cloudRepo.id),
    );
  }

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>仓库管理</h1>

      <section className={styles.section} aria-label="本地仓库">
        <h2 className={styles.sectionTitle}>本地仓库</h2>
        <div className={styles.form}>
          <label htmlFor="local-path">本地路径</label>
          <input
            id="local-path"
            type="text"
            placeholder="/Users/you/projects"
            value={localPath}
            onChange={(event) => setLocalPath(event.target.value)}
          />
          <button type="button" disabled={localBusy} onClick={() => void handleRegisterLocal()}>
            注册本地仓库
          </button>
          <button type="button" disabled={localBusy} onClick={() => void handleScan()}>
            扫描父目录
          </button>
        </div>
        {localError ? (
          <div className={styles.error} role="alert">
            {localError}
          </div>
        ) : null}
        {scanResult ? (
          <div className={styles.result} data-testid="scan-result">
            <p>发现 {scanResult.found.length} 个仓库：</p>
            <ul>
              {scanResult.found.map((item) => (
                <li key={item.path}>{item.path}</li>
              ))}
            </ul>
            <p>已注册 {scanResult.registered.length} 个仓库</p>
          </div>
        ) : null}
      </section>

      <section className={styles.section} aria-label="云端仓库">
        <h2 className={styles.sectionTitle}>云端仓库</h2>
        <form className={styles.form} onSubmit={(event) => void handleSaveCredential(event)}>
          <label htmlFor="cloud-platform">平台</label>
          <select
            id="cloud-platform"
            value={platform}
            onChange={(event) => {
              setPlatform(event.target.value as 'github' | 'gitlab');
              setToken('');
              setCloudError(null);
            }}
          >
            <option value="github">GitHub</option>
            <option value="gitlab">GitLab</option>
          </select>

          <label htmlFor="cloud-token">访问令牌（PAT）</label>
          <input
            id="cloud-token"
            type="password"
            autoComplete="off"
            placeholder="输入 Personal Access Token"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <p className={styles.hint} data-testid="token-hint">
            仅存本机，永不上传
          </p>
          <button type="submit" disabled={credentialBusy}>
            {credentialBusy ? '保存中…' : '保存凭据'}
          </button>
        </form>
        {credentialsError ? (
          <div className={styles.error} role="alert">
            {credentialsError}
          </div>
        ) : null}
        {activeCredential ? (
          <p className={styles.result} data-testid="credential-meta">
            当前凭据：{activeCredential.platform}（{activeCredential.id}）
          </p>
        ) : null}
        {!activeCredential ? (
          <p className={styles.hint} data-testid="cloud-no-credential">
            尚未添加凭据，请先在上方保存访问令牌。
          </p>
        ) : null}
        <div className={styles.form}>
          <button
            type="button"
            disabled={!activeCredential || cloudBusy}
            onClick={() => setCloudVersion((value) => value + 1)}
          >
            {cloudBusy ? '加载中…' : '列出云端仓库'}
          </button>
        </div>
        {cloudError ? (
          <div className={styles.error} role="alert" data-testid="cloud-error">
            {cloudError}
          </div>
        ) : null}
        {cloudRepos.length > 0 ? (
          <div className={styles.cloudList}>
            <ul>
              {cloudRepos.map((repo) => {
                const registered = isCloudRegistered(repo);
                return (
                  <li
                    key={repo.id}
                    data-testid={`cloud-repo-${repo.id}`}
                    className={registered ? styles.registered : undefined}
                  >
                    <label>
                      <input
                        type="checkbox"
                        disabled={registered || cloudBusy}
                        checked={registered || selectedCloudIds.has(repo.id)}
                        onChange={() => toggleCloudRepo(repo.id)}
                      />
                      {repo.name}
                    </label>
                    {registered ? (
                      <span className={styles.registeredTag} data-testid="cloud-registered">
                        已注册
                      </span>
                    ) : null}
                    <span className={styles.url}>{repo.url}</span>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              disabled={selectedCloudIds.size === 0 || cloudBusy}
              onClick={() => void handleAddCloudRepos()}
            >
              添加选中仓库
            </button>
          </div>
        ) : null}

        <h3 className={styles.subTitle}>凭据列表</h3>
        {credentials.length === 0 ? (
          <p className={styles.hint}>暂无凭据</p>
        ) : (
          <ul className={styles.repoList}>
            {credentials.map((credential) => (
              <li
                key={credential.id}
                className={styles.repoItem}
                data-testid={`credential-${credential.id}`}
              >
                <span className={styles.repoName}>{credential.platform}</span>
                <span className={styles.repoType}>{credential.id}</span>
                <button
                  type="button"
                  aria-label={`删除凭据 ${credential.platform}`}
                  onClick={() => void handleDeleteCredential(credential)}
                >
                  删除凭据
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-label="Webhook">
        <h2 className={styles.sectionTitle}>Webhook</h2>
        {webhookError ? (
          <div className={styles.error} role="alert" data-testid="webhook-error">
            {webhookError}
          </div>
        ) : null}
        {webhookConfig ? (
          <>
            <div className={styles.webhookRow}>
              <span className={styles.webhookLabel}>GitHub URL</span>
              <code className={styles.url} data-testid="webhook-github-url">
                {webhookConfig.githubUrl}
              </code>
              <button
                type="button"
                aria-label="复制 GitHub URL"
                onClick={() => void handleCopy('github', webhookConfig.githubUrl)}
              >
                {copiedField === 'github' ? '已复制' : '复制'}
              </button>
            </div>
            <div className={styles.webhookRow}>
              <span className={styles.webhookLabel}>GitLab URL</span>
              <code className={styles.url} data-testid="webhook-gitlab-url">
                {webhookConfig.gitlabUrl}
              </code>
              <button
                type="button"
                aria-label="复制 GitLab URL"
                onClick={() => void handleCopy('gitlab', webhookConfig.gitlabUrl)}
              >
                {copiedField === 'gitlab' ? '已复制' : '复制'}
              </button>
            </div>
            <p className={styles.hint} data-testid="webhook-tunnel-hint">
              {webhookConfig.tunnelHint}
            </p>

            <h3 className={styles.subTitle}>密钥</h3>
            {webhookConfig.secretConfigured ? (
              <>
                <div className={styles.form}>
                  <button
                    type="button"
                    disabled={webhookBusy}
                    onClick={() => void handleRotateWebhookSecret()}
                  >
                    {webhookBusy ? '轮换中…' : '轮换密钥'}
                  </button>
                  <span className={styles.hint} data-testid="webhook-rotate-hint">
                    轮换后旧密钥立即失效，需到 GitHub/GitLab 重填
                  </span>
                </div>
              </>
            ) : (
              <div className={styles.form}>
                <button
                  type="button"
                  disabled={webhookBusy}
                  onClick={() => void handleRotateWebhookSecret()}
                >
                  {webhookBusy ? '生成中…' : '生成密钥'}
                </button>
                <span className={styles.hint}>尚未配置密钥</span>
              </div>
            )}
            {webhookSecret ? (
              <div className={styles.secretBox} data-testid="webhook-secret">
                <code>{webhookSecret}</code>
                <button
                  type="button"
                  aria-label="复制密钥"
                  onClick={() => void handleCopy('secret', webhookSecret)}
                >
                  {copiedField === 'secret' ? '已复制' : '复制'}
                </button>
                <p className={styles.hint} data-testid="webhook-secret-once-hint">
                  密钥仅显示这一次，请立即保存；不落本地存储、不写日志。
                </p>
              </div>
            ) : null}
          </>
        ) : !webhookError ? (
          <p className={styles.hint}>加载中…</p>
        ) : null}

        <div className={styles.deliverySection} data-testid="webhook-deliveries-section">
          <h3 className={styles.subTitle}>投递历史</h3>
          <div className={styles.deliveryActions}>
            <button
              type="button"
              data-testid="webhook-deliveries-refresh"
              disabled={deliveriesLoading}
              onClick={() => void refreshDeliveries()}
            >
              {deliveriesLoading ? '加载中…' : '刷新投递历史'}
            </button>
            <button
              type="button"
              data-testid="webhook-deliveries-clear"
              disabled={
                deliveriesLoading || deliveriesClearing || (deliveries?.length ?? 0) === 0
              }
              onClick={() => void handleClearDeliveries()}
            >
              {deliveriesClearing ? '清空中…' : '清空投递历史'}
            </button>
          </div>
          {deliveriesError ? (
            <div className={styles.error} role="alert" data-testid="webhook-deliveries-error">
              {deliveriesError}
            </div>
          ) : null}
          {deliveriesLoading ? (
            <p className={styles.hint}>加载中…</p>
          ) : (deliveries?.length ?? 0) === 0 ? (
            <p className={styles.hint} data-testid="webhook-deliveries-empty">
              暂无投递记录
            </p>
          ) : (
            <ul className={styles.deliveryList} data-testid="webhook-deliveries">
              {deliveries!.map((item) => (
                <li
                  key={item.id}
                  className={styles.deliveryItem}
                  data-testid={`webhook-delivery-${item.id}`}
                  data-outcome={item.outcome}
                >
                  <span className={styles.deliveryTime}>{formatDateTime(item.receivedAt)}</span>
                  <span className={styles.deliveryPlatform}>
                    {DELIVERY_PLATFORM_LABELS[item.platform]}
                  </span>
                  <span className={styles.deliveryOutcome}>{DELIVERY_OUTCOME_LABELS[item.outcome]}</span>
                  {item.eventType ? (
                    <span
                      className={styles.deliveryEventType}
                      data-testid={`webhook-delivery-event-${item.id}`}
                    >
                      {item.eventType}
                    </span>
                  ) : null}
                  {item.summary ? (
                    <span
                      className={styles.deliverySummary}
                      data-testid={`webhook-delivery-summary-${item.id}`}
                    >
                      {item.summary}
                    </span>
                  ) : null}
                  {item.repoId ? (
                    <Link
                      to={`/repos/${item.repoId}`}
                      className={styles.deliveryRepoLink}
                      data-testid={`webhook-delivery-repo-${item.id}`}
                    >
                      查看仓库
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className={styles.section} aria-label="已注册仓库">
        <h2 className={styles.sectionTitle}>已注册仓库</h2>
        {reposError || actionError ? (
          <div className={styles.error} role="alert">
            {reposError || actionError}
          </div>
        ) : null}
        {reposLoading ? (
          <p className={styles.hint}>加载中…</p>
        ) : (
          <>
            <h3 className={styles.subTitle}>活跃仓库</h3>
            <ul className={styles.repoList}>
              {activeRepos.map((repo) => (
                <li key={repo.id} className={styles.repoItem} data-testid={`manage-repo-${repo.id}`}>
                  <span className={styles.repoName}>{repo.name}</span>
                  <span className={styles.repoType}>{repo.type}</span>
                  <button
                    type="button"
                    aria-label={`删除 ${repo.name}`}
                    onClick={() => void handleDeleteRepo(repo.id)}
                  >
                    删除
                  </button>
                </li>
              ))}
              {activeRepos.length === 0 ? <li className={styles.hint}>暂无活跃仓库</li> : null}
            </ul>
            <h3 className={styles.subTitle}>已归档仓库</h3>
            <ul className={styles.repoList}>
              {archivedRepos.map((repo) => (
                <li key={repo.id} className={styles.repoItem} data-testid={`manage-repo-${repo.id}`}>
                  <span className={styles.repoName}>{repo.name}</span>
                  <span className={styles.repoType}>{repo.type}</span>
                  <span className={styles.archived} data-testid="archived-badge">
                    已归档
                  </span>
                </li>
              ))}
              {archivedRepos.length === 0 ? <li className={styles.hint}>暂无已归档仓库</li> : null}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
