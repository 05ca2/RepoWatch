import { PREVIEW_LIMIT_BYTES } from '../constants';
import type {
  ApiErrorBody,
  AutomationSettings,
  CancelRunResponse,
  UpdateAutomationSettingsBody,
  CloudCredentialMeta,
  CloudRepo,
  Event,
  EventQuery,
  CreateTaskBody,
  FileEntry,
  MirrorInfo,
  OverviewStats,
  Page,
  Repository,
  SearchResponse,
  ScanResult,
  StarCheckResponse,
  StatusResponse,
  Task,
  TaskAgentInfo,
  TaskRun,
  TaskRunDetail,
  TaskTemplate,
  UpdateTaskBody,
  WebhookDeliveryList,
  WebhookDeliveryOutcome,
  WebhookDeliveryPlatform,
} from '../types';
import type { WebhookConfig, WebhookSecretRotateResponse } from '@repo-watch/shared';
import type { ApiClient } from './client';
import { ApiClientError, errorMessage, toApiClientError } from './errors';
import { tr } from '../i18n/translate';

export type ContentPreviewResult =
  | { kind: 'text'; contentType: string; content: string }
  | { kind: 'image'; contentType: string }
  | { kind: 'pdf'; contentType: string }
  | { kind: 'too_large'; limitBytes: number; message: string }
  | { kind: 'not_previewable'; message: string };

function repoPath(repoId: string, suffix: string): string {
  return `/api/repos/${encodeURIComponent(repoId)}${suffix}`;
}

export function listRepos(client: ApiClient, includeArchived = false): Promise<Repository[]> {
  return client.request<Repository[]>(`/api/repos${includeArchived ? '?includeArchived=1' : ''}`);
}

export function registerLocalRepo(client: ApiClient, path: string): Promise<Repository> {
  return client.postJson<Repository>('/api/repos', { type: 'local', path });
}

export function registerCloudRepo(
  client: ApiClient,
  type: 'github' | 'gitlab',
  remoteUrl: string,
  credentialId: string,
): Promise<Repository> {
  return client.postJson<Repository>('/api/repos', { type, remoteUrl, credentialId });
}

export function scanRepos(client: ApiClient, parentPath: string): Promise<ScanResult> {
  return client.postJson<ScanResult>('/api/repos/scan', { parentPath });
}

export function deleteRepo(client: ApiClient, id: string): Promise<void> {
  return client.request<void>(repoPath(id, ''), { method: 'DELETE' });
}

export function getEvents(
  client: ApiClient,
  repoId: string,
  query: EventQuery = {},
): Promise<Page<Event>> {
  const params = new URLSearchParams();
  if (query.category) params.set('category', query.category);
  if (query.action) params.set('action', query.action);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.q) params.set('q', query.q);
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.pageSize !== undefined) params.set('pageSize', String(query.pageSize));
  const qs = params.toString();
  return client.request<Page<Event>>(repoPath(repoId, `/events${qs ? `?${qs}` : ''}`));
}

export function getStatus(client: ApiClient): Promise<StatusResponse> {
  return client.request<StatusResponse>('/api/status');
}

export function getFiles(client: ApiClient, repoId: string, path = ''): Promise<FileEntry[]> {
  return client.request<FileEntry[]>(
    repoPath(repoId, `/files?path=${encodeURIComponent(path)}`),
  );
}

async function parseContentResponse(response: Response): Promise<ContentPreviewResult> {
  if (response.ok) {
    const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
    if (contentType.startsWith('text/')) {
      return { kind: 'text', contentType, content: await response.text() };
    }
    if (contentType.startsWith('image/')) {
      return { kind: 'image', contentType };
    }
    if (contentType === 'application/pdf') {
      return { kind: 'pdf', contentType };
    }
    throw new ApiClientError('NOT_PREVIEWABLE', tr('error.NOT_PREVIEWABLE'), 415);
  }
  if (response.status === 413) {
    let limitBytes = PREVIEW_LIMIT_BYTES;
    try {
      const payload = (await response.json()) as ApiErrorBody;
      if (typeof payload.error?.details?.limitBytes === 'number') {
        limitBytes = payload.error.details.limitBytes;
      }
    } catch {
      // 保留默认限制
    }
    return {
      kind: 'too_large',
      limitBytes,
      message: errorMessage(new ApiClientError('FILE_TOO_LARGE', '', 413, { limitBytes })),
    };
  }
  if (response.status === 415) {
    return {
      kind: 'not_previewable',
      message: errorMessage(new ApiClientError('NOT_PREVIEWABLE', '', 415)),
    };
  }
  throw await toApiClientError(response);
}

export function filePreviewUrl(repoId: string, path: string): string {
  return repoPath(repoId, `/file?path=${encodeURIComponent(path)}`);
}

export async function getFile(
  client: ApiClient,
  repoId: string,
  path: string,
): Promise<ContentPreviewResult> {
  const response = await client.requestRaw(filePreviewUrl(repoId, path));
  return parseContentResponse(response);
}

export function fileDownloadUrl(repoId: string, path: string): string {
  return repoPath(repoId, `/file/download?path=${encodeURIComponent(path)}`);
}

export async function downloadFile(client: ApiClient, repoId: string, path: string): Promise<Blob> {
  const response = await client.requestRaw(fileDownloadUrl(repoId, path));
  if (!response.ok) {
    throw await toApiClientError(response);
  }
  return response.blob();
}

export async function getHistory(
  client: ApiClient,
  repoId: string,
  path: string,
  ref: string,
): Promise<ContentPreviewResult> {
  const response = await client.requestRaw(historyPreviewUrl(repoId, path, ref));
  return parseContentResponse(response);
}

export function historyPreviewUrl(repoId: string, path: string, ref: string): string {
  return repoPath(
    repoId,
    `/file/history?path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}`,
  );
}

export function historyDownloadUrl(repoId: string, path: string, ref: string): string {
  return repoPath(
    repoId,
    `/file/history?path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}&download=1`,
  );
}

export function listCloudRepos(client: ApiClient, platform: 'github' | 'gitlab'): Promise<CloudRepo[]> {
  return client.request<CloudRepo[]>(`/api/cloud/repos?platform=${platform}`);
}

export function saveCredential(
  client: ApiClient,
  platform: 'github' | 'gitlab',
  token: string,
): Promise<CloudCredentialMeta> {
  return client.postJson<CloudCredentialMeta>('/api/credentials', { platform, token });
}

export function listCredentials(client: ApiClient): Promise<CloudCredentialMeta[]> {
  return client.request<CloudCredentialMeta[]>('/api/credentials');
}

export function deleteCredential(client: ApiClient, id: string): Promise<void> {
  return client.request<void>(`/api/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function getWebhookConfig(client: ApiClient): Promise<WebhookConfig> {
  return client.request<WebhookConfig>('/api/webhook/config');
}

export function rotateWebhookSecret(client: ApiClient): Promise<WebhookSecretRotateResponse> {
  return client.postJson<WebhookSecretRotateResponse>('/api/webhook/secret/rotate', {});
}

export function getWebhookDeliveries(
  client: ApiClient,
  options: {
    limit?: number;
    platform?: WebhookDeliveryPlatform;
    outcome?: WebhookDeliveryOutcome;
  } = {},
): Promise<WebhookDeliveryList> {
  const params = new URLSearchParams();
  params.set('limit', String(options.limit ?? 50));
  if (options.platform) params.set('platform', options.platform);
  if (options.outcome) params.set('outcome', options.outcome);
  return client.request<WebhookDeliveryList>(`/api/webhook/deliveries?${params.toString()}`);
}

export function clearWebhookDeliveries(client: ApiClient): Promise<void> {
  return client.request<void>('/api/webhook/deliveries', { method: 'DELETE' });
}

export function getMirrorStatus(client: ApiClient, repoId: string): Promise<MirrorInfo> {
  return client.request<MirrorInfo>(repoPath(repoId, '/mirror'));
}

export async function syncMirror(client: ApiClient, repoId: string): Promise<void> {
  const response = await client.requestRaw(repoPath(repoId, '/mirror/sync'), { method: 'POST' });
  if (!response.ok) {
    throw await toApiClientError(response);
  }
}

export function checkStarred(
  client: ApiClient,
  owner: string,
  repo: string,
): Promise<StarCheckResponse> {
  const params = new URLSearchParams({ owner, repo });
  return client.request<StarCheckResponse>(`/api/github/starred?${params.toString()}`);
}

function taskPath(id: string, suffix = ''): string {
  return `/api/tasks/${encodeURIComponent(id)}${suffix}`;
}

export function getTasks(client: ApiClient, repoId?: string): Promise<Task[]> {
  const qs = repoId ? `?repoId=${encodeURIComponent(repoId)}` : '';
  return client.request<Task[]>(`/api/tasks${qs}`);
}

/** CreateTaskBodySchema 中 enabled/templateId 有默认值，提交时允许省略。 */
export type CreateTaskPayload = Omit<CreateTaskBody, 'enabled' | 'templateId'> &
  Partial<Pick<CreateTaskBody, 'enabled' | 'templateId'>>;

export function createTask(client: ApiClient, body: CreateTaskPayload): Promise<Task> {
  return client.postJson<Task>('/api/tasks', body);
}

export function updateTask(client: ApiClient, id: string, body: UpdateTaskBody): Promise<Task> {
  return client.request<Task>(taskPath(id), {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
}

export function deleteTask(client: ApiClient, id: string): Promise<void> {
  return client.request<void>(taskPath(id), { method: 'DELETE' });
}

export function runTask(client: ApiClient, id: string): Promise<{ runId: string }> {
  return client.postJson<{ runId: string }>(taskPath(id, '/run'), {});
}

export function getTaskRuns(client: ApiClient, id: string, limit = 20): Promise<TaskRun[]> {
  return client.request<TaskRun[]>(taskPath(id, `/runs?limit=${limit}`));
}

export function getTaskRunDetail(
  client: ApiClient,
  taskId: string,
  runId: string,
): Promise<TaskRunDetail> {
  return client.request<TaskRunDetail>(
    taskPath(taskId, `/runs/${encodeURIComponent(runId)}`),
  );
}

export function cancelTaskRun(
  client: ApiClient,
  taskId: string,
  runId: string,
): Promise<CancelRunResponse> {
  return client.postJson<CancelRunResponse>(
    taskPath(taskId, `/runs/${encodeURIComponent(runId)}/cancel`),
    {},
  );
}

export function getTemplates(client: ApiClient): Promise<TaskTemplate[]> {
  return client.request<TaskTemplate[]>('/api/tasks/templates');
}

export function getAgents(client: ApiClient): Promise<TaskAgentInfo[]> {
  return client.request<TaskAgentInfo[]>('/api/tasks/agents');
}

export function getAutomationSettings(client: ApiClient): Promise<AutomationSettings> {
  return client.request<AutomationSettings>('/api/automation/settings');
}

export function updateAutomationSettings(
  client: ApiClient,
  body: UpdateAutomationSettingsBody,
): Promise<AutomationSettings> {
  return client.request<AutomationSettings>('/api/automation/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
}

export function previewCron(
  client: ApiClient,
  cron: string,
  count = 3,
): Promise<{ next: string[] }> {
  const params = new URLSearchParams({ cron, count: String(count) });
  return client.request<{ next: string[] }>(`/api/tasks/cron/preview?${params.toString()}`);
}

export function searchAll(client: ApiClient, q: string, limit = 5): Promise<SearchResponse> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  return client.request<SearchResponse>(`/api/search?${params.toString()}`);
}

export function getOverviewStats(client: ApiClient, days = 30): Promise<OverviewStats> {
  return client.request<OverviewStats>(`/api/stats/overview?days=${days}`);
}
