import type { Transport } from '../src/api/client';
import { PREVIEW_LIMIT_BYTES } from '../src/constants';
import type {
  CloudCredentialMeta,
  CloudRepo,
  Event,
  FileEntry,
  MirrorInfo,
  Repository,
  StatusResponse,
  WebhookConfig,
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
}

export interface FakeTransport extends Transport {
  calls: TransportCall[];
  repos: Repository[];
  events: Event[];
  files: FileEntry[];
  credentials: CloudCredentialMeta[];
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

/**
 * 测试用 fake transport：内存状态 + 与后端 Phase 2/4 契约一致的路由/错误码，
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

    if (segments[0] === 'api' && segments[1] === 'webhook') {
      if (segments.length === 3 && segments[2] === 'config' && httpMethod === 'GET') {
        // 契约：不回显密钥
        return jsonResponse(200, { ...webhookConfig });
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

    return errorResponse(404, 'NOT_FOUND', `Unmatched fake route: ${httpMethod} ${url.pathname}`);
  }) as FakeTransport;

  transport.calls = calls;
  transport.repos = repos;
  transport.events = events;
  transport.files = files;
  transport.credentials = credentials;
  return transport;
}
