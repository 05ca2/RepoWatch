import { DEFAULT_AUTOMATION_SETTINGS } from '@repo-watch/shared';
import type { Transport } from '../src/api/client';
import { PREVIEW_LIMIT_BYTES } from '../src/constants';
import type {
  AutomationSettings,
  CloudCredentialMeta,
  CloudRepo,
  Event,
  FileEntry,
  MirrorInfo,
  OverviewStats,
  Repository,
  SearchResponse,
  StatusResponse,
  Task,
  TaskAgentInfo,
  TaskRun,
  TaskTemplate,
  TaskType,
  WatchAction,
  WebhookConfig,
  WebhookDelivery,
  WebhookDeliveryList,
} from '../src/types';
import {
  FIXTURE_EVENTS,
  FIXTURE_FILE_CONTENTS,
  FIXTURE_FILE_ENTRIES,
  FIXTURE_REPOS,
  FIXTURE_WATCHER_STATES,
} from './fixtures';

export interface TransportCall {
  method: string;
  path: string;
  body?: any;
}

export interface CloudReposErrorOption {
  status: number;
  code: string;
  message?: string;
  details?: Record<string, unknown>;
}

export interface FakeTransportOptions {
  repos?: Repository[];
  events?: Event[];
  files?: FileEntry[];
  cloudRepos?: CloudRepo[];
  cloudReposError?: CloudReposErrorOption;
  webhookConfig?: Partial<WebhookConfig>;
  mirrorStatus?: Partial<MirrorInfo>;
  starred?: boolean | null;
  tasks?: Task[];
  taskRuns?: Record<string, TaskRun[]>;
  taskTemplates?: TaskTemplate[];
  taskAgents?: TaskAgentInfo[];
  taskCreateError?: CloudReposErrorOption;
  taskPatchError?: CloudReposErrorOption;
  agentsError?: CloudReposErrorOption;
  agentsDelayMs?: number;
  searchError?: CloudReposErrorOption;
  searchDelayMs?: number;
  statsOverviewError?: CloudReposErrorOption;
  statsDelayMs?: number;
  reposError?: CloudReposErrorOption;
  automationSettings?: AutomationSettings;
  automationSettingsError?: CloudReposErrorOption;
  statusError?: CloudReposErrorOption;
  taskRunDetailError?: CloudReposErrorOption;
  webhookDeliveriesError?: CloudReposErrorOption;
  taskRunLogs?: Record<string, { log: string; logTruncated?: boolean }>;
  webhookDeliveries?: WebhookDelivery[];
}

export interface FakeTransport extends Transport {
  calls: TransportCall[];
  repos: Repository[];
  events: Event[];
  files: FileEntry[];
  credentials: CloudCredentialMeta[];
  tasks: Task[];
  deliveries: WebhookDelivery[];
}

const ALLOWED_CLOUD_HOSTS = ['github.com', 'www.github.com', 'gitlab.com', 'www.gitlab.com'];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return jsonResponse(status, { error: { code, message, ...(details ? { details } : {}) } });
}

function noContent(): Response {
  return new Response(null, { status: 204 });
}

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

function previewMime(fileName: string): string | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'svg' || ext === 'bin') return null;
  if (['md', 'ts', 'tsx', 'js', 'jsx', 'json', 'txt', 'css', 'yml', 'yaml'].includes(ext) || !ext) {
    return 'text/plain; charset=utf-8';
  }
  return null;
}

function parseBody(init?: RequestInit): Record<string, any> {
  if (typeof init?.body !== 'string' || init.body.length === 0) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(init.body);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, any>) : {};
  } catch {
    return {};
  }
}

function parseCronField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const slash = part.split('/');
    if (slash.length > 2) return null;
    let step = 1;
    let rangePart = part;
    if (slash.length === 2) {
      if (!/^\d+$/.test(slash[1]) || Number(slash[1]) <= 0) return null;
      step = Number(slash[1]);
      rangePart = slash[0];
    }
    let start: number;
    let end: number;
    if (rangePart === '*') {
      if (slash.length === 2) {
        start = min;
        end = max;
      } else {
        for (let value = min; value <= max; value += 1) values.add(value);
        continue;
      }
    } else if (/^\d+$/.test(rangePart)) {
      start = Number(rangePart);
      end = slash.length === 2 ? max : start;
    } else {
      const dash = rangePart.split('-');
      if (dash.length !== 2 || !/^\d+$/.test(dash[0]) || !/^\d+$/.test(dash[1])) return null;
      start = Number(dash[0]);
      end = Number(dash[1]);
    }
    if (start < min || end > max || start > end) return null;
    for (let value = start; value <= end; value += step) values.add(value);
  }
  return values.size > 0 ? [...values].sort((a, b) => a - b) : null;
}

function parseFakeCron(cron: string): {
  minutes: number[];
  hours: number[];
  days: number[];
  months: number[];
  weekdays: number[];
  domRestricted: boolean;
  dowRestricted: boolean;
} | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dom, month, dow] = fields;
  const minutes = parseCronField(minute, 0, 59);
  const hours = parseCronField(hour, 0, 23);
  const days = parseCronField(dom, 1, 31);
  const months = parseCronField(month, 1, 12);
  const weekdays = parseCronField(dow, 0, 7);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  return {
    minutes,
    hours,
    days,
    months,
    weekdays: [...new Set(weekdays.map((value) => value % 7))].sort((a, b) => a - b),
    domRestricted: !/^\*$/.test(dom) && !dom.startsWith('*/'),
    dowRestricted: !/^\*$/.test(dow) && !dow.startsWith('*/'),
  };
}

/** 7 天窗口内求接下来 count 次执行时间（UTC ISO），供前端 cron 预览单测使用。 */
function nextFakeRuns(cron: string, after: Date, count: number): string[] {
  const parsed = parseFakeCron(cron);
  if (!parsed) return [];
  const result: string[] = [];
  const current = new Date(Math.floor(after.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 7 * 24 * 60 && result.length < count; i += 1) {
    const minute = current.getMinutes();
    const hour = current.getHours();
    const day = current.getDate();
    const month = current.getMonth() + 1;
    const weekday = current.getDay();
    if (
      parsed.minutes.includes(minute) &&
      parsed.hours.includes(hour) &&
      parsed.months.includes(month)
    ) {
      const domMatch = parsed.days.includes(day);
      const dowMatch = parsed.weekdays.includes(weekday);
      const dayMatch =
        parsed.domRestricted && parsed.dowRestricted
          ? domMatch || dowMatch
          : parsed.domRestricted
            ? domMatch
            : parsed.dowRestricted
              ? dowMatch
              : true;
      if (dayMatch) result.push(current.toISOString());
    }
    current.setMinutes(current.getMinutes() + 1);
  }
  return result;
}

const DEFAULT_TASK_TEMPLATES: TaskTemplate[] = [
  {
    id: 'ai-news',
    name: '每日 AI 资讯',
    description: '每天让智能体抓取最新 AI 资讯，写入 news/YYYY-MM-DD.md',
    prompt:
      '你是 AI 资讯编辑。请联网搜索今天（{{date}}）最新的 AI 行业资讯（至少 5 条），把结果写入当前仓库的 news/{{date}}.md 文件（目录不存在则创建）。',
    suggestedCron: '0 8 * * *',
    defaultAgent: 'pi',
  },
];

const DEFAULT_TASK_AGENTS: TaskAgentInfo[] = [
  { id: 'pi', label: 'pi', binary: 'pi', path: '/usr/local/bin/pi', available: true },
  {
    id: 'codebuddy',
    label: 'CodeBuddy',
    binary: 'codebuddy',
    path: '/usr/local/bin/codebuddy',
    available: true,
  },
  { id: 'codex', label: 'Codex', binary: 'codex', path: '/usr/local/bin/codex', available: true },
  { id: 'claude', label: 'Claude', binary: 'claude', path: null, available: false },
  {
    id: 'opencode',
    label: 'OpenCode',
    binary: 'opencode',
    path: '/usr/local/bin/opencode',
    available: true,
  },
  { id: 'gemini', label: 'Gemini', binary: 'gemini', path: '/usr/local/bin/gemini', available: true },
  {
    id: 'cursor-agent',
    label: 'Cursor Agent',
    binary: 'cursor-agent',
    path: '/usr/local/bin/cursor-agent',
    available: true,
  },
  { id: 'goose', label: 'Goose', binary: 'goose', path: '/usr/local/bin/goose', available: true },
  { id: 'grok', label: 'Grok', binary: 'grok', path: '/usr/local/bin/grok', available: true },
  { id: 'qoder', label: 'Qoder', binary: 'qoder', path: null, available: false },
  { id: 'aider', label: 'Aider', binary: 'aider', path: null, available: false },
  { id: 'trae', label: 'Trae', binary: 'traecli', path: null, available: false },
  { id: 'zcode', label: 'ZCode', binary: 'zcode', path: null, available: false },
  { id: 'copilot', label: 'GitHub Copilot', binary: 'copilot', path: null, available: false },
  { id: 'kimi', label: 'Kimi Code', binary: 'kimi', path: null, available: false },
];

/**
 * 测试用 fake transport：内存状态 + 与后端 Phase 2/4/10b 契约一致的路由/错误码，
 * 不启动真实 server、不发起网络请求。/api/cloud/repos 需平台凭据，否则 404 CREDENTIAL_NOT_FOUND。
 */
export function createFakeTransport(options: FakeTransportOptions = {}): FakeTransport {
  const repos: Repository[] = (options.repos ?? FIXTURE_REPOS).map((repo) => ({
    ...repo,
    watchOptions: { ...repo.watchOptions },
  }));
  const events = [...(options.events ?? FIXTURE_EVENTS)];
  const files = [...(options.files ?? FIXTURE_FILE_ENTRIES)];
  const credentials: CloudCredentialMeta[] = [];
  const watcherStates: Record<string, 'running' | 'stopped' | 'error'> = {
    ...FIXTURE_WATCHER_STATES,
  };
  const calls: TransportCall[] = [];
  let repoCounter = 0;
  let credentialCounter = 0;
  let webhookSecretCounter = 0;
  let taskCounter = 0;
  let runCounter = 0;
  const tasks: Task[] = [...(options.tasks ?? [])];
  const runs: Record<string, TaskRun[]> = { ...(options.taskRuns ?? {}) };
  const deliveries: WebhookDelivery[] = [...(options.webhookDeliveries ?? [])];
  const taskTemplates = [...(options.taskTemplates ?? DEFAULT_TASK_TEMPLATES)];
  const taskAgents = [...(options.taskAgents ?? DEFAULT_TASK_AGENTS)];
  const automationSettings: AutomationSettings = {
    ...DEFAULT_AUTOMATION_SETTINGS,
    ...(options.automationSettings ?? {}),
  };
  const webhookConfig: WebhookConfig = {
    secretConfigured: options.webhookConfig?.secretConfigured ?? false,
    githubUrl:
      options.webhookConfig?.githubUrl ?? 'http://127.0.0.1:6500/api/webhooks/github',
    gitlabUrl:
      options.webhookConfig?.gitlabUrl ?? 'http://127.0.0.1:6500/api/webhooks/gitlab',
    tunnelHint:
      options.webhookConfig?.tunnelHint ?? '需公网可达，隧道只暴露 /api/webhooks/* 两个路径',
  };

  const nextRepoId = () =>
    `90000000-0000-4000-8000-${String(++repoCounter).padStart(12, '0')}`;
  const nextCredentialId = () =>
    `70000000-0000-4000-8000-${String(++credentialCounter).padStart(12, '0')}`;
  const nextTaskId = () =>
    `80000000-0000-4000-8000-${String(++taskCounter).padStart(12, '0')}`;
  const nextRunId = () =>
    `81000000-0000-4000-8000-${String(++runCounter).padStart(12, '0')}`;

  const findRepo = (id: string) => repos.find((repo) => repo.id === id);

  function registerLocal(pathInput: string): Response {
    const path = pathInput.trim();
    if (!path || !path.startsWith('/')) {
      return errorResponse(400, 'VALIDATION_FAILED', 'path must be absolute');
    }
    const existing = repos.find((repo) => repo.type === 'local' && repo.path === path);
    if (existing && !existing.archived) {
      return errorResponse(409, 'REPO_ALREADY_EXISTS', 'Repository already exists');
    }
    if (existing) {
      existing.archived = false;
      existing.lastSyncedAt = null;
      watcherStates[existing.id] = 'stopped';
      return jsonResponse(200, existing);
    }
    const name = path.split('/').filter(Boolean).pop() ?? path;
    const created: Repository = {
      id: nextRepoId(),
      name,
      type: 'local',
      path,
      isGit: true,
      archived: false,
      watchOptions: { fsWatch: true, gitPoll: true, cloudPoll: false },
      createdAt: new Date().toISOString(),
      lastSyncedAt: null,
    };
    repos.push(created);
    watcherStates[created.id] = 'stopped';
    return jsonResponse(201, created);
  }

  function registerCloud(type: 'github' | 'gitlab', remoteUrlInput: string, credentialId: string): Response {
    if (!credentials.some((item) => item.id === credentialId)) {
      return errorResponse(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found');
    }
    if (credentials.find((item) => item.id === credentialId)?.platform !== type) {
      return errorResponse(400, 'VALIDATION_FAILED', 'Credential platform does not match');
    }
    let parsed: URL;
    try {
      parsed = new URL(remoteUrlInput);
    } catch {
      return errorResponse(400, 'VALIDATION_FAILED', 'Invalid remoteUrl');
    }
    if (!ALLOWED_CLOUD_HOSTS.includes(parsed.hostname)) {
      return errorResponse(422, 'PATH_NOT_ALLOWED', 'Remote host is not allowed');
    }
    const existing = repos.find((repo) => repo.remoteUrl === remoteUrlInput);
    if (existing && !existing.archived) {
      return errorResponse(409, 'REPO_ALREADY_EXISTS', 'Repository already exists');
    }
    if (existing) {
      existing.archived = false;
      existing.lastSyncedAt = null;
      watcherStates[existing.id] = 'stopped';
      return jsonResponse(200, existing);
    }
    const name = parsed.pathname.replace(/^\/+|\/+$/g, '');
    const created: Repository = {
      id: nextRepoId(),
      name,
      type,
      remoteUrl: remoteUrlInput,
      cloudId: name,
      isGit: true,
      archived: false,
      watchOptions: { fsWatch: false, gitPoll: false, cloudPoll: true },
      createdAt: new Date().toISOString(),
      lastSyncedAt: null,
    };
    repos.push(created);
    watcherStates[created.id] = 'stopped';
    return jsonResponse(201, created);
  }

  function findFileEntry(filePath: string): FileEntry | undefined {
    return files.find(
      (item) =>
        item.path === filePath && item.type === 'file' && !item.path.split('/').includes('.git'),
    );
  }

  const transport = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, 'http://fake.local');
    let method = init?.method;
    if (!method && typeof input === 'object' && !(input instanceof URL) && 'method' in input) {
      method = input.method;
    }
    const httpMethod = (method ?? 'GET').toUpperCase();
    const body = parseBody(init);
    const segments = url.pathname.split('/').filter(Boolean);
    calls.push({ method: httpMethod, path: `${url.pathname}${url.search}`, body });

    if (segments[0] === 'api' && segments[1] === 'repos') {
      if (segments.length === 2 && httpMethod === 'GET') {
        if (options.reposError) {
          const { status, code, message, details } = options.reposError;
          return errorResponse(status, code, message ?? code, details);
        }
        const includeArchived = url.searchParams.get('includeArchived') === '1';
        return jsonResponse(200, includeArchived ? repos : repos.filter((repo) => !repo.archived));
      }
      if (segments.length === 2 && httpMethod === 'POST') {
        if (body.type === 'local') {
          return registerLocal(typeof body.path === 'string' ? body.path : '');
        }
        if (body.type === 'github' || body.type === 'gitlab') {
          return registerCloud(
            body.type,
            typeof body.remoteUrl === 'string' ? body.remoteUrl : '',
            typeof body.credentialId === 'string' ? body.credentialId : '',
          );
        }
        return errorResponse(400, 'VALIDATION_FAILED', 'Unsupported repository type');
      }
      if (segments.length === 3 && segments[2] === 'scan' && httpMethod === 'POST') {
        const parentPath = typeof body.parentPath === 'string' ? body.parentPath.trim() : '';
        if (!parentPath || !parentPath.startsWith('/')) {
          return errorResponse(400, 'VALIDATION_FAILED', 'parentPath must be absolute');
        }
        const base = parentPath.replace(/\/+$/, '');
        const found = [
          { path: `${base}/alpha-service`, name: 'alpha-service' },
          { path: `${base}/beta-tools`, name: 'beta-tools' },
        ];
        const registered: Repository[] = [];
        for (const item of found) {
          const response = registerLocal(item.path);
          if (response.ok) {
            registered.push((await response.json()) as Repository);
          }
        }
        return jsonResponse(200, { found, registered });
      }
      const repoId = segments[2];
      if (segments.length === 3 && httpMethod === 'DELETE') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        repo.archived = true;
        watcherStates[repo.id] = 'stopped';
        return noContent();
      }
      if (segments.length === 4 && segments[3] === 'events' && httpMethod === 'GET') {
        if (!findRepo(repoId)) {
          return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        }
        let list = events.filter((event) => event.repoId === repoId);
        const category = url.searchParams.get('category');
        if (category) list = list.filter((event) => event.category === category);
        const action = url.searchParams.get('action');
        if (action) list = list.filter((event) => event.action === action);
        const from = url.searchParams.get('from');
        if (from) {
          const fromMs = Date.parse(from);
          if (!Number.isNaN(fromMs)) {
            list = list.filter((event) => Date.parse(event.timestamp) >= fromMs);
          }
        }
        const to = url.searchParams.get('to');
        if (to) {
          const toMs = Date.parse(to);
          if (!Number.isNaN(toMs)) {
            list = list.filter((event) => Date.parse(event.timestamp) <= toMs);
          }
        }
        const q = url.searchParams.get('q');
        if (q) {
          const needle = q.toLowerCase();
          list = list.filter((event) => (event.filePath ?? '').toLowerCase().includes(needle));
        }
        list.sort((a, b) => b.seq - a.seq);
        const page = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
        const pageSize = Math.min(
          200,
          Math.max(1, Number(url.searchParams.get('pageSize') ?? '50') || 50),
        );
        const total = list.length;
        const start = (page - 1) * pageSize;
        return jsonResponse(200, {
          items: list.slice(start, start + pageSize),
          total,
          page,
          pageSize,
        });
      }
      if (segments.length === 4 && segments[3] === 'files' && httpMethod === 'GET') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        if (repo.archived) return errorResponse(410, 'REPO_ARCHIVED', 'Repository is archived');
        const dir = (url.searchParams.get('path') ?? '').replace(/^\/+|\/+$/g, '');
        if (dir && !files.some((entry) => entry.path === dir && entry.type === 'dir')) {
          return errorResponse(404, 'PATH_NOT_FOUND', 'Path not found');
        }
        const entries = files.filter(
          (entry) => !entry.path.split('/').includes('.git') && parentOf(entry.path) === dir,
        );
        return jsonResponse(200, entries);
      }
      if (segments.length === 4 && segments[3] === 'file' && httpMethod === 'GET') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        if (repo.archived) return errorResponse(410, 'REPO_ARCHIVED', 'Repository is archived');
        const filePath = url.searchParams.get('path') ?? '';
        const entry = findFileEntry(filePath);
        if (!entry) return errorResponse(404, 'PATH_NOT_FOUND', 'Path not found');
        if (entry.size > PREVIEW_LIMIT_BYTES) {
          return errorResponse(413, 'FILE_TOO_LARGE', 'FILE_TOO_LARGE', {
            limitBytes: PREVIEW_LIMIT_BYTES,
          });
        }
        const mime = previewMime(entry.name);
        if (!mime || !entry.previewable) {
          return errorResponse(415, 'NOT_PREVIEWABLE', 'NOT_PREVIEWABLE');
        }
        const headers: Record<string, string> = {
          'Content-Type': mime,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': 'sandbox',
        };
        if (mime.startsWith('text/')) {
          return new Response(FIXTURE_FILE_CONTENTS[filePath] ?? `// content: ${filePath}\n`, {
            status: 200,
            headers,
          });
        }
        return new Response(new Uint8Array([0]), { status: 200, headers });
      }
      if (segments.length === 5 && segments[3] === 'file' && segments[4] === 'download' && httpMethod === 'GET') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        if (repo.archived) return errorResponse(410, 'REPO_ARCHIVED', 'Repository is archived');
        const filePath = url.searchParams.get('path') ?? '';
        const entry = findFileEntry(filePath);
        if (!entry) return errorResponse(404, 'PATH_NOT_FOUND', 'Path not found');
        return new Response(FIXTURE_FILE_CONTENTS[filePath] ?? 'binary content', {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename="${entry.name}"`,
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      if (segments.length === 5 && segments[3] === 'file' && segments[4] === 'history' && httpMethod === 'GET') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        if (repo.archived) return errorResponse(410, 'REPO_ARCHIVED', 'Repository is archived');
        const filePath = url.searchParams.get('path') ?? '';
        const ref = url.searchParams.get('ref') ?? '';
        if (!/^[0-9a-f]{40}$/.test(ref)) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Request validation failed');
        }
        const entry = findFileEntry(filePath);
        if (!entry) return errorResponse(404, 'PATH_NOT_FOUND', 'Path not found');
        const content = `// history ${filePath} @ ${ref}\n${FIXTURE_FILE_CONTENTS[filePath] ?? ''}`;
        if (url.searchParams.get('download') === '1') {
          return new Response(content, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': `attachment; filename="${entry.name}"`,
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        if (entry.size > PREVIEW_LIMIT_BYTES) {
          return errorResponse(413, 'FILE_TOO_LARGE', 'FILE_TOO_LARGE', {
            limitBytes: PREVIEW_LIMIT_BYTES,
          });
        }
        const mime = previewMime(entry.name);
        if (!mime) {
          return errorResponse(415, 'NOT_PREVIEWABLE', 'NOT_PREVIEWABLE');
        }
        const headers: Record<string, string> = {
          'Content-Type': mime,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': 'sandbox',
        };
        if (mime.startsWith('text/')) {
          return new Response(content, { status: 200, headers });
        }
        return new Response(new Uint8Array([0]), { status: 200, headers });
      }
      if (segments.length === 4 && segments[3] === 'mirror' && httpMethod === 'GET') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        const mirror = options.mirrorStatus ?? {};
        return jsonResponse(200, {
          status: mirror.status ?? 'ready',
          lastSyncedAt:
            mirror.lastSyncedAt !== undefined ? mirror.lastSyncedAt : repo.lastSyncedAt,
          ...(mirror.message !== undefined ? { message: mirror.message } : {}),
        });
      }
      if (segments.length === 5 && segments[3] === 'mirror' && segments[4] === 'sync' && httpMethod === 'POST') {
        const repo = findRepo(repoId);
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        return noContent();
      }
    }

    if (segments[0] === 'api' && segments[1] === 'status' && segments.length === 2 && httpMethod === 'GET') {
      if (options.statusError) {
        const { status, code, message, details } = options.statusError;
        return errorResponse(status, code, message ?? code, details);
      }
      const status: StatusResponse = {
        uptime: 12345,
        repos: repos
          .filter((repo) => !repo.archived)
          .map((repo) => ({
            id: repo.id,
            lastSyncedAt: repo.lastSyncedAt,
            watcherState: watcherStates[repo.id] ?? 'stopped',
          })),
      };
      return jsonResponse(200, status);
    }

    if (segments[0] === 'api' && segments[1] === 'cloud' && segments[2] === 'repos' && httpMethod === 'GET') {
      const platform = url.searchParams.get('platform');
      if (platform !== 'github' && platform !== 'gitlab') {
        return errorResponse(400, 'VALIDATION_FAILED', 'platform must be github or gitlab');
      }
      if (!credentials.some((item) => item.platform === platform)) {
        return errorResponse(404, 'CREDENTIAL_NOT_FOUND', 'CREDENTIAL_NOT_FOUND');
      }
      if (options.cloudReposError) {
        const { status, code, message, details } = options.cloudReposError;
        return errorResponse(status, code, message ?? code, details);
      }
      return jsonResponse(200, options.cloudRepos ?? []);
    }

    if (segments[0] === 'api' && segments[1] === 'github' && segments[2] === 'starred' && httpMethod === 'GET') {
      const owner = url.searchParams.get('owner') ?? '';
      const repo = url.searchParams.get('repo') ?? '';
      if (!owner || !repo) {
        return errorResponse(400, 'VALIDATION_FAILED', 'owner and repo are required');
      }
      return jsonResponse(200, { starred: options.starred ?? null });
    }

    if (
      segments[0] === 'api' &&
      segments[1] === 'automation' &&
      segments[2] === 'settings' &&
      segments.length === 3
    ) {
      if (options.automationSettingsError) {
        const { status, code, message, details } = options.automationSettingsError;
        return errorResponse(status, code, message ?? code, details);
      }
      if (httpMethod === 'GET') {
        return jsonResponse(200, { ...automationSettings });
      }
      if (httpMethod === 'PATCH') {
        const patch = body as Record<string, unknown>;
        const allowed = ['realtimeAutomationEnabled', 'scheduledAutomationEnabled', 'syncIntervalMs'];
        const keys = Object.keys(patch);
        if (keys.length === 0 || keys.some((key) => !allowed.includes(key))) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid automation settings body');
        }
        if (
          (patch.realtimeAutomationEnabled !== undefined &&
            typeof patch.realtimeAutomationEnabled !== 'boolean') ||
          (patch.scheduledAutomationEnabled !== undefined &&
            typeof patch.scheduledAutomationEnabled !== 'boolean') ||
          (patch.syncIntervalMs !== undefined &&
            ![60000, 180000, 300000, 600000].includes(Number(patch.syncIntervalMs)))
        ) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid automation settings body');
        }
        Object.assign(automationSettings, patch);
        return jsonResponse(200, { ...automationSettings });
      }
    }

    if (segments[0] === 'api' && segments[1] === 'webhook') {
      if (segments.length === 3 && segments[2] === 'config' && httpMethod === 'GET') {
        // 契约：不回显密钥
        return jsonResponse(200, { ...webhookConfig });
      }
      if (segments.length === 3 && segments[2] === 'deliveries' && httpMethod === 'GET') {
        if (options.webhookDeliveriesError) {
          const { status, code, message, details } = options.webhookDeliveriesError;
          return errorResponse(status, code, message ?? code, details);
        }
        const rawLimit = url.searchParams.get('limit');
        const limit = rawLimit === null ? 50 : Number(rawLimit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid limit');
        }
        const platform = url.searchParams.get('platform');
        if (platform !== null && platform !== 'github' && platform !== 'gitlab') {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid platform');
        }
        const outcome = url.searchParams.get('outcome');
        const validOutcomes = [
          'accepted',
          'ignored',
          'unmatched',
          'invalid_signature',
          'invalid_payload',
          'secret_unconfigured',
        ];
        if (outcome !== null && !validOutcomes.includes(outcome)) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid outcome');
        }
        let list = deliveries.filter(
          (item) =>
            (platform === null || item.platform === platform) &&
            (outcome === null || item.outcome === outcome),
        );
        // 相同 receivedAt 时较晚插入在前：先反转再做稳定降序排序
        list = [...list]
          .reverse()
          .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
        const response: WebhookDeliveryList = {
          items: list.slice(0, limit),
          total: list.length,
        };
        return jsonResponse(200, response);
      }
      if (segments.length === 3 && segments[2] === 'deliveries' && httpMethod === 'DELETE') {
        if (options.webhookDeliveriesError) {
          const { status, code, message, details } = options.webhookDeliveriesError;
          return errorResponse(status, code, message ?? code, details);
        }
        deliveries.splice(0, deliveries.length);
        return noContent();
      }
      if (segments.length === 4 && segments[2] === 'secret' && segments[3] === 'rotate' && httpMethod === 'POST') {
        webhookSecretCounter += 1;
        webhookConfig.secretConfigured = true;
        return jsonResponse(200, { secret: `whsec_mock_secret_${webhookSecretCounter}` });
      }
    }

    if (segments[0] === 'api' && segments[1] === 'credentials') {
      if (segments.length === 2 && httpMethod === 'GET') {
        return jsonResponse(200, credentials);
      }
      if (segments.length === 2 && httpMethod === 'POST') {
        const platform = body.platform;
        const token = body.token;
        if ((platform !== 'github' && platform !== 'gitlab') || typeof token !== 'string' || token.length === 0) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid credential body');
        }
        if (credentials.some((item) => item.platform === platform)) {
          return errorResponse(409, 'CREDENTIAL_EXISTS', 'CREDENTIAL_EXISTS');
        }
        // fake 也不保存/不打印/不回显 token
        const meta: CloudCredentialMeta = {
          id: nextCredentialId(),
          platform,
          scopes: [],
          createdAt: new Date().toISOString(),
        };
        credentials.push(meta);
        return jsonResponse(201, meta);
      }
      if (segments.length === 3 && httpMethod === 'DELETE') {
        const index = credentials.findIndex((item) => item.id === segments[2]);
        if (index === -1) {
          return errorResponse(404, 'CREDENTIAL_NOT_FOUND', 'CREDENTIAL_NOT_FOUND');
        }
        credentials.splice(index, 1);
        return noContent();
      }
    }

    if (segments[0] === 'api' && segments[1] === 'search' && segments.length === 2 && httpMethod === 'GET') {
      if (options.searchDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.searchDelayMs));
      }
      if (options.searchError) {
        const { status, code, message, details } = options.searchError;
        return errorResponse(status, code, message ?? code, details);
      }
      const query = (url.searchParams.get('q') ?? '').trim();
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit === null ? 5 : Number(rawLimit);
      if (!query || query.length > 100 || !Number.isInteger(limit) || limit < 1 || limit > 20) {
        return errorResponse(400, 'VALIDATION_FAILED', 'Invalid search query');
      }
      const needle = query.toLowerCase();
      const matchedRepos = repos
        .filter((repo) =>
          [repo.name, repo.path ?? '', repo.remoteUrl ?? ''].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
        .slice(0, limit);
      const matchedTasks = [...tasks]
        .filter((task) =>
          [task.name, task.prompt].some((value) => value.toLowerCase().includes(needle)),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit);
      const matchedEvents = events
        .filter((event) =>
          [event.action, event.filePath ?? '', JSON.stringify(event.detail)].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        )
        .sort((a, b) => b.seq - a.seq)
        .slice(0, limit);
      const response: SearchResponse = {
        query,
        repos: matchedRepos,
        tasks: matchedTasks,
        events: matchedEvents,
      };
      return jsonResponse(200, response);
    }

    if (
      segments[0] === 'api' &&
      segments[1] === 'stats' &&
      segments[2] === 'overview' &&
      segments.length === 3 &&
      httpMethod === 'GET'
    ) {
      if (options.statsDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.statsDelayMs));
      }
      if (options.statsOverviewError) {
        const { status, code, message, details } = options.statsOverviewError;
        return errorResponse(status, code, message ?? code, details);
      }
      const rawDays = url.searchParams.get('days');
      const days = rawDays === null ? 30 : Number(rawDays);
      if (!Number.isInteger(days) || days < 7 || days > 90) {
        return errorResponse(400, 'VALIDATION_FAILED', 'Invalid days parameter');
      }
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const tomorrowStart = new Date(todayStart.getTime() + 86400000);
      const start = new Date(todayStart.getTime() - (days - 1) * 86400000);
      const dateKey = (date: Date) =>
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const daily = Array.from({ length: days }, (_, index) => {
        const day = new Date(start.getTime() + index * 86400000);
        return { date: dateKey(day), count: 0 };
      });
      const dailyIndex = new Map(daily.map((item, index) => [item.date, index]));
      const totals = { total: events.length, file: 0, git: 0, cloud: 0, task: 0 };
      const countsByRepo = new Map<string, number>();
      for (const event of events) {
        if (event.category in totals) {
          totals[event.category as keyof typeof totals] += 1;
        }
        countsByRepo.set(event.repoId, (countsByRepo.get(event.repoId) ?? 0) + 1);
        const ts = Date.parse(event.timestamp);
        if (!Number.isNaN(ts) && ts >= start.getTime() && ts < tomorrowStart.getTime()) {
          const index = dailyIndex.get(dateKey(new Date(ts)));
          if (index !== undefined) daily[index].count += 1;
        }
      }
      const namesById = new Map(repos.map((repo) => [repo.id, repo.name]));
      const topRepos = [...countsByRepo.entries()]
        .map(([repoId, count]) => ({ repoId, name: namesById.get(repoId) ?? repoId, count }))
        .filter((item) => item.count > 0)
        .sort(
          (a, b) =>
            b.count - a.count || a.name.localeCompare(b.name) || a.repoId.localeCompare(b.repoId),
        )
        .slice(0, 5);
      const response: OverviewStats = { days, totals, daily, topRepos };
      return jsonResponse(200, response);
    }

    if (segments[0] === 'api' && segments[1] === 'tasks') {
      if (segments.length === 3 && segments[2] === 'templates' && httpMethod === 'GET') {
        return jsonResponse(200, taskTemplates);
      }
      if (segments.length === 3 && segments[2] === 'agents' && httpMethod === 'GET') {
        if (options.agentsDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.agentsDelayMs));
        }
        if (options.agentsError) {
          const { status, code, message, details } = options.agentsError;
          return errorResponse(status, code, message ?? code, details);
        }
        return jsonResponse(200, taskAgents);
      }
      if (segments.length === 4 && segments[2] === 'cron' && segments[3] === 'preview' && httpMethod === 'GET') {
        const cron = url.searchParams.get('cron') ?? '';
        const count = Math.min(10, Math.max(1, Number(url.searchParams.get('count') ?? '3') || 3));
        if (!parseFakeCron(cron)) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid cron expression');
        }
        return jsonResponse(200, { next: nextFakeRuns(cron, new Date(), count) });
      }
      if (segments.length === 2 && httpMethod === 'GET') {
        const repoFilter = url.searchParams.get('repoId');
        const typeFilter = url.searchParams.get('type') as TaskType | null;
        if (typeFilter !== null && typeFilter !== 'schedule' && typeFilter !== 'watch') {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid type');
        }
        return jsonResponse(
          200,
          tasks.filter(
            (task) =>
              (!repoFilter || task.repoId === repoFilter) &&
              (!typeFilter || (task.type ?? 'schedule') === typeFilter),
          ),
        );
      }
      if (segments.length === 2 && httpMethod === 'POST') {
        if (options.taskCreateError) {
          const { status, code, message, details } = options.taskCreateError;
          return errorResponse(status, code, message ?? code, details);
        }
        const repo = findRepo(typeof body.repoId === 'string' ? body.repoId : '');
        if (!repo) return errorResponse(404, 'REPO_NOT_FOUND', 'Repository not found');
        if (repo.archived) return errorResponse(410, 'REPO_ARCHIVED', 'Repository is archived');
        if (repo.type !== 'local') return errorResponse(422, 'PATH_NOT_ALLOWED', 'Not a local repository');
        if (
          typeof body.name !== 'string' || !body.name.trim() ||
          typeof body.prompt !== 'string' || !body.prompt.trim() ||
          (body.type !== 'watch' && (typeof body.cron !== 'string' || !parseFakeCron(body.cron))) ||
          !taskAgents.some((item) => item.id === body.agent)
        ) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid task body');
        }
        const createAgent = taskAgents.find((item) => item.id === body.agent);
        if (!createAgent?.available) {
          return errorResponse(422, 'AGENT_NOT_FOUND', 'Agent is not available');
        }
        const now = new Date().toISOString();
        const enabled = body.enabled !== false;
        const taskType: TaskType = body.type === 'watch' ? 'watch' : 'schedule';
        let watchPattern: string | null = null;
        let watchActions: WatchAction[] | null = null;
        if (taskType === 'watch') {
          if (typeof body.watchPattern !== 'string' || !body.watchPattern.trim()) {
            return errorResponse(400, 'VALIDATION_FAILED', 'watchPattern is required');
          }
          watchPattern = body.watchPattern.trim();
          const validActions: WatchAction[] = ['add', 'modify', 'rename'];
          watchActions =
            Array.isArray(body.watchActions) && body.watchActions.length > 0
              ? body.watchActions.filter((item: unknown): item is WatchAction =>
                  validActions.includes(item as WatchAction),
                )
              : ['add', 'modify'];
          if (watchActions.length === 0) {
            return errorResponse(400, 'VALIDATION_FAILED', 'Invalid watchActions');
          }
        }
        const task: Task = {
          id: nextTaskId(),
          name: body.name,
          repoId: repo.id,
          agent: body.agent,
          prompt: body.prompt,
          cron: taskType === 'watch' ? '' : body.cron,
          templateId: taskType === 'watch' ? null : typeof body.templateId === 'string' ? body.templateId : null,
          type: taskType,
          watchPattern,
          watchActions,
          enabled,
          archived: false,
          createdAt: now,
          updatedAt: now,
          nextRunAt:
            taskType === 'watch'
              ? null
              : enabled
                ? nextFakeRuns(body.cron, new Date(), 1)[0] ?? null
                : null,
        };
        tasks.push(task);
        runs[task.id] = [];
        return jsonResponse(201, task);
      }
      const taskId = segments[2];
      const task = tasks.find((item) => item.id === taskId);
      if (!task) return errorResponse(404, 'TASK_NOT_FOUND', 'Task not found');
      if (segments.length === 3 && httpMethod === 'PATCH') {
        if (options.taskPatchError) {
          const { status, code, message, details } = options.taskPatchError;
          return errorResponse(status, code, message ?? code, details);
        }
        const isWatchTask = (task.type ?? 'schedule') === 'watch';
        if (isWatchTask && body.cron !== undefined) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Watch tasks do not accept cron');
        }
        if (!isWatchTask && (body.watchPattern !== undefined || body.watchActions !== undefined)) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Scheduled tasks do not accept watch fields');
        }
        if (isWatchTask && body.watchPattern !== undefined) {
          if (typeof body.watchPattern !== 'string' || !body.watchPattern.trim()) {
            return errorResponse(400, 'VALIDATION_FAILED', 'Invalid watchPattern');
          }
          body.watchPattern = body.watchPattern.trim();
        }
        if (isWatchTask && body.watchActions !== undefined) {
          const validActions: WatchAction[] = ['add', 'modify', 'rename'];
          if (
            !Array.isArray(body.watchActions) ||
            body.watchActions.length === 0 ||
            !body.watchActions.every((item: unknown) =>
              validActions.includes(item as WatchAction),
            )
          ) {
            return errorResponse(400, 'VALIDATION_FAILED', 'Invalid watchActions');
          }
        }
        if (!isWatchTask && body.cron !== undefined && !parseFakeCron(body.cron)) {
          return errorResponse(400, 'VALIDATION_FAILED', 'Invalid cron expression');
        }
        if (body.agent !== undefined && body.agent !== task.agent) {
          const nextAgent = taskAgents.find((item) => item.id === body.agent);
          if (!nextAgent?.available) {
            return errorResponse(422, 'AGENT_NOT_FOUND', 'Agent is not available');
          }
        }
        if (body.archived === true && (runs[taskId] ?? []).some((run) => run.status === 'running')) {
          return errorResponse(409, 'TASK_RUNNING', 'Task is already running');
        }
        const previous = { ...task };
        Object.assign(task, body, { updatedAt: new Date().toISOString() });
        if (isWatchTask) {
          task.nextRunAt = null;
        } else if (task.archived) {
          task.nextRunAt = null;
        } else if (
          previous.archived ||
          task.cron !== previous.cron ||
          task.enabled !== previous.enabled
        ) {
          task.nextRunAt = task.enabled ? nextFakeRuns(task.cron, new Date(), 1)[0] ?? null : null;
        }
        return jsonResponse(200, task);
      }
      if (segments.length === 3 && httpMethod === 'DELETE') {
        const index = tasks.findIndex((item) => item.id === taskId);
        if (index !== -1) tasks.splice(index, 1);
        delete runs[taskId];
        return noContent();
      }
      if (segments.length === 4 && segments[3] === 'runs' && httpMethod === 'GET') {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));
        const list = [...(runs[taskId] ?? [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
        return jsonResponse(200, list.slice(0, limit));
      }
      if (segments.length === 5 && segments[3] === 'runs' && httpMethod === 'GET') {
        if (options.taskRunDetailError) {
          const { status, code, message, details } = options.taskRunDetailError;
          return errorResponse(status, code, message ?? code, details);
        }
        const run = (runs[taskId] ?? []).find((item) => item.id === segments[4]);
        if (!run) {
          return errorResponse(404, 'RUN_NOT_FOUND', 'Run not found');
        }
        const logOverride = options.taskRunLogs?.[run.id];
        return jsonResponse(200, {
          ...run,
          taskName: task.name,
          log: logOverride?.log ?? run.logTail,
          logTruncated: logOverride?.logTruncated ?? false,
        });
      }
      if (
        segments.length === 6 &&
        segments[3] === 'runs' &&
        segments[5] === 'cancel' &&
        httpMethod === 'POST'
      ) {
        const run = (runs[taskId] ?? []).find((item) => item.id === segments[4]);
        if (!run) {
          return errorResponse(404, 'RUN_NOT_FOUND', 'Run not found');
        }
        if (run.status !== 'running') {
          return errorResponse(409, 'RUN_NOT_RUNNING', 'Run is not running');
        }
        run.status = 'failed';
        run.error = 'CANCELLED_BY_USER';
        run.finishedAt = new Date().toISOString();
        run.exitCode = null;
        run.commitHash = null;
        return jsonResponse(200, {
          runId: run.id,
          status: 'failed',
          error: 'CANCELLED_BY_USER',
        });
      }
      if (segments.length === 4 && segments[3] === 'run' && httpMethod === 'POST') {
        if (task.archived) {
          return errorResponse(410, 'TASK_ARCHIVED', 'Task is archived');
        }
        if ((runs[taskId] ?? []).some((run) => run.status === 'running')) {
          return errorResponse(409, 'TASK_RUNNING', 'Task is already running');
        }
        const runAgent = taskAgents.find((item) => item.id === task.agent);
        if (!runAgent?.available) {
          return errorResponse(422, 'AGENT_NOT_FOUND', 'Agent is not available');
        }
        const now = new Date().toISOString();
        const run: TaskRun = {
          id: nextRunId(),
          taskId,
          trigger: 'manual',
          status: 'running',
          startedAt: now,
          finishedAt: null,
          exitCode: null,
          commitHash: null,
          error: null,
          logTail: '',
        };
        runs[taskId] = [run, ...(runs[taskId] ?? [])];
        return jsonResponse(202, { runId: run.id });
      }
    }

    return errorResponse(404, 'NOT_FOUND', `Unmatched fake route: ${httpMethod} ${url.pathname}`);
  }) as FakeTransport;

  transport.calls = calls;
  transport.repos = repos;
  transport.events = events;
  transport.files = files;
  transport.credentials = credentials;
  transport.tasks = tasks;
  transport.deliveries = deliveries;
  return transport;
}
