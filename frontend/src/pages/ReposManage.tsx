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
import { useI18n } from '../i18n/LanguageContext';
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

const DELIVERY_SUMMARY_KEYS: Partial<Record<WebhookDelivery['outcome'], string>> = {
  secret_unconfigured: 'manage.summary.secret_unconfigured',
  invalid_signature: 'manage.summary.invalid_signature',
  invalid_payload: 'manage.summary.invalid_payload',
  ignored: 'manage.summary.ignored',
  unmatched: 'manage.summary.unmatched',
};

export interface ReposManageProps {
  client?: ApiClient;
}

export function ReposManage({ client = apiClient }: ReposManageProps) {
  const { t, language } = useI18n();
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
      showToast(t('manage.deliveriesCleared'), 'success');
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
      setLocalError(t('manage.enterAbsPath'));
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
      setLocalError(t('manage.enterAbsPath'));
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
      setCredentialsError(t('manage.enterToken'));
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
      setWebhookError(t('common.copyFailed'));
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
      <h1 className={styles.title}>{t('manage.title')}</h1>

      <section className={styles.section} aria-label={t('manage.local')}>
        <h2 className={styles.sectionTitle}>{t('manage.local')}</h2>
        <div className={styles.form}>
          <label htmlFor="local-path">{t('manage.localPath')}</label>
          <input
            id="local-path"
            type="text"
            placeholder="/Users/you/projects"
            value={localPath}
            onChange={(event) => setLocalPath(event.target.value)}
          />
          <button type="button" disabled={localBusy} onClick={() => void handleRegisterLocal()}>
            {t('manage.registerLocal')}
          </button>
          <button type="button" disabled={localBusy} onClick={() => void handleScan()}>
            {t('manage.scanParent')}
          </button>
        </div>
        {localError ? (
          <div className={styles.error} role="alert">
            {localError}
          </div>
        ) : null}
        {scanResult ? (
          <div className={styles.result} data-testid="scan-result">
            <p>{t('manage.foundRepos', { count: scanResult.found.length })}</p>
            <ul>
              {scanResult.found.map((item) => (
                <li key={item.path}>{item.path}</li>
              ))}
            </ul>
            <p>{t('manage.registeredRepos', { count: scanResult.registered.length })}</p>
          </div>
        ) : null}
      </section>

      <section className={styles.section} aria-label={t('manage.cloud')}>
        <h2 className={styles.sectionTitle}>{t('manage.cloud')}</h2>
        <form className={styles.form} onSubmit={(event) => void handleSaveCredential(event)}>
          <label htmlFor="cloud-platform">{t('manage.platform')}</label>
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

          <label htmlFor="cloud-token">{t('manage.token')}</label>
          <input
            id="cloud-token"
            type="password"
            autoComplete="off"
            placeholder={t('manage.tokenPlaceholder')}
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <p className={styles.hint} data-testid="token-hint">
            {t('manage.tokenHint')}
          </p>
          <button type="submit" disabled={credentialBusy}>
            {credentialBusy ? t('common.saving') : t('manage.saveCredential')}
          </button>
        </form>
        {credentialsError ? (
          <div className={styles.error} role="alert">
            {credentialsError}
          </div>
        ) : null}
        {activeCredential ? (
          <p className={styles.result} data-testid="credential-meta">
            {t('manage.currentCredential', { platform: activeCredential.platform, id: activeCredential.id })}
          </p>
        ) : null}
        {!activeCredential ? (
          <p className={styles.hint} data-testid="cloud-no-credential">
            {t('manage.noCredential')}
          </p>
        ) : null}
        <div className={styles.form}>
          <button
            type="button"
            disabled={!activeCredential || cloudBusy}
            onClick={() => setCloudVersion((value) => value + 1)}
          >
            {cloudBusy ? t('common.loading') : t('manage.listCloudRepos')}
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
                        {t('manage.registered')}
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
              {t('manage.addSelected')}
            </button>
          </div>
        ) : null}

        <h3 className={styles.subTitle}>{t('manage.credentialList')}</h3>
        {credentials.length === 0 ? (
          <p className={styles.hint}>{t('manage.noCredentials')}</p>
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
                  aria-label={t('manage.deleteCredentialAria', { platform: credential.platform })}
                  onClick={() => void handleDeleteCredential(credential)}
                >
                  {t('common.deleteCredential')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-label={t('manage.webhook')}>
        <h2 className={styles.sectionTitle}>{t('manage.webhook')}</h2>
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
                aria-label={t('manage.copyGithubUrl')}
                onClick={() => void handleCopy('github', webhookConfig.githubUrl)}
              >
                {copiedField === 'github' ? t('common.copied') : t('common.copy')}
              </button>
            </div>
            <div className={styles.webhookRow}>
              <span className={styles.webhookLabel}>GitLab URL</span>
              <code className={styles.url} data-testid="webhook-gitlab-url">
                {webhookConfig.gitlabUrl}
              </code>
              <button
                type="button"
                aria-label={t('manage.copyGitlabUrl')}
                onClick={() => void handleCopy('gitlab', webhookConfig.gitlabUrl)}
              >
                {copiedField === 'gitlab' ? t('common.copied') : t('common.copy')}
              </button>
            </div>
            <p className={styles.hint} data-testid="webhook-tunnel-hint">
              {language === 'en' ? t('manage.tunnelHint') : webhookConfig.tunnelHint}
            </p>

            <h3 className={styles.subTitle}>{t('manage.secret')}</h3>
            {webhookConfig.secretConfigured ? (
              <>
                <div className={styles.form}>
                  <button
                    type="button"
                    disabled={webhookBusy}
                    onClick={() => void handleRotateWebhookSecret()}
                  >
                    {webhookBusy ? t('manage.rotating') : t('manage.rotateSecret')}
                  </button>
                  <span className={styles.hint} data-testid="webhook-rotate-hint">
                    {t('manage.rotateHint')}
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
                  {webhookBusy ? t('manage.generating') : t('manage.generateSecret')}
                </button>
                <span className={styles.hint}>{t('manage.noSecret')}</span>
              </div>
            )}
            {webhookSecret ? (
              <div className={styles.secretBox} data-testid="webhook-secret">
                <code>{webhookSecret}</code>
                <button
                  type="button"
                  aria-label={t('manage.copySecret')}
                  onClick={() => void handleCopy('secret', webhookSecret)}
                >
                  {copiedField === 'secret' ? t('common.copied') : t('common.copy')}
                </button>
                <p className={styles.hint} data-testid="webhook-secret-once-hint">
                  {t('manage.secretOnceHint')}
                </p>
              </div>
            ) : null}
          </>
        ) : !webhookError ? (
          <p className={styles.hint}>{t('common.loading')}</p>
        ) : null}

        <div className={styles.deliverySection} data-testid="webhook-deliveries-section">
          <h3 className={styles.subTitle}>{t('manage.deliveries')}</h3>
          <div className={styles.deliveryActions}>
            <button
              type="button"
              data-testid="webhook-deliveries-refresh"
              disabled={deliveriesLoading}
              onClick={() => void refreshDeliveries()}
            >
              {deliveriesLoading ? t('common.loading') : t('manage.refreshDeliveries')}
            </button>
            <button
              type="button"
              data-testid="webhook-deliveries-clear"
              disabled={
                deliveriesLoading || deliveriesClearing || (deliveries?.length ?? 0) === 0
              }
              onClick={() => void handleClearDeliveries()}
            >
              {deliveriesClearing ? t('manage.clearingDeliveries') : t('manage.clearDeliveries')}
            </button>
          </div>
          {deliveriesError ? (
            <div className={styles.error} role="alert" data-testid="webhook-deliveries-error">
              {deliveriesError}
            </div>
          ) : null}
          {deliveriesLoading ? (
            <p className={styles.hint}>{t('common.loading')}</p>
          ) : (deliveries?.length ?? 0) === 0 ? (
            <p className={styles.hint} data-testid="webhook-deliveries-empty">
              {t('manage.deliveriesEmpty')}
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
                    {item.platform === 'github' ? 'GitHub' : 'GitLab'}
                  </span>
                  <span className={styles.deliveryOutcome}>{t(`manage.outcome.${item.outcome}`)}</span>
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
                      {language === 'en' && DELIVERY_SUMMARY_KEYS[item.outcome]
                        ? t(DELIVERY_SUMMARY_KEYS[item.outcome]!)
                        : item.summary}
                    </span>
                  ) : null}
                  {item.repoId ? (
                    <Link
                      to={`/repos/${item.repoId}`}
                      className={styles.deliveryRepoLink}
                      data-testid={`webhook-delivery-repo-${item.id}`}
                    >
                      {t('common.viewRepo')}
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className={styles.section} aria-label={t('manage.registeredReposSection')}>
        <h2 className={styles.sectionTitle}>{t('manage.registeredReposSection')}</h2>
        {reposError || actionError ? (
          <div className={styles.error} role="alert">
            {reposError || actionError}
          </div>
        ) : null}
        {reposLoading ? (
          <p className={styles.hint}>{t('common.loading')}</p>
        ) : (
          <>
            <h3 className={styles.subTitle}>{t('manage.activeRepos')}</h3>
            <ul className={styles.repoList}>
              {activeRepos.map((repo) => (
                <li key={repo.id} className={styles.repoItem} data-testid={`manage-repo-${repo.id}`}>
                  <span className={styles.repoName}>{repo.name}</span>
                  <span className={styles.repoType}>{repo.type}</span>
                  <button
                    type="button"
                    aria-label={t('manage.deleteRepoAria', { name: repo.name })}
                    onClick={() => void handleDeleteRepo(repo.id)}
                  >
                    {t('common.delete')}
                  </button>
                </li>
              ))}
              {activeRepos.length === 0 ? <li className={styles.hint}>{t('manage.noActiveRepos')}</li> : null}
            </ul>
            <h3 className={styles.subTitle}>{t('manage.archivedRepos')}</h3>
            <ul className={styles.repoList}>
              {archivedRepos.map((repo) => (
                <li key={repo.id} className={styles.repoItem} data-testid={`manage-repo-${repo.id}`}>
                  <span className={styles.repoName}>{repo.name}</span>
                  <span className={styles.repoType}>{repo.type}</span>
                  <span className={styles.archived} data-testid="archived-badge">
                    {t('common.archived')}
                  </span>
                </li>
              ))}
              {archivedRepos.length === 0 ? <li className={styles.hint}>{t('manage.noArchivedRepos')}</li> : null}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
