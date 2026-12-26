import { describe, expect, it, vi } from 'vitest';
import { createClient } from '../src/api/client';
import {
  deleteCredential,
  deleteRepo,
  downloadFile,
  fileDownloadUrl,
  getEvents,
  getFile,
  getFiles,
  getHistory,
  getStatus,
  historyDownloadUrl,
  listCloudRepos,
  listCredentials,
  listRepos,
  registerCloudRepo,
  registerLocalRepo,
  saveCredential,
  scanRepos,
} from '../src/api/endpoints';
import { ApiClientError, errorMessage, toApiClientError } from '../src/api/errors';
import { mergeRepoSummaries } from '../src/viewModel';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_CLOUD_REPOS, REPO_ID_1, REPO_ID_4 } from './fixtures';

const VALID_SHA = 'b'.repeat(40);

describe('api endpoints', () => {
  it('lists repos (active/archived), status and merges RepoSummary', async () => {
    const transport = createFakeTransport();
    const client = createClient(transport);

    const active = await listRepos(client);
    expect(active.map((repo) => repo.id)).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ]);
    const all = await listRepos(client, true);
    expect(all).toHaveLength(4);
    expect(all.some((repo) => repo.archived)).toBe(true);

    const status = await getStatus(client);
    const summaries = mergeRepoSummaries(active, status);
    expect(summaries.find((repo) => repo.id === REPO_ID_1)?.watcherState).toBe('running');
    expect(summaries.find((repo) => repo.id === '33333333-3333-4333-8333-333333333333')?.watcherState).toBe('error');
    expect(transport.calls[0]).toMatchObject({ method: 'GET', path: '/api/repos' });
  });

  it('registers local/scan/soft-deletes and maps REPO_ALREADY_EXISTS / REPO_NOT_FOUND', async () => {
    const transport = createFakeTransport();
    const client = createClient(transport);

    await expect(
      registerLocalRepo(client, '/Users/dev/projects/repo-watch'),
    ).rejects.toMatchObject({ code: 'REPO_ALREADY_EXISTS', status: 409 });
    try {
      await registerLocalRepo(client, '/Users/dev/projects/repo-watch');
    } catch (err) {
      expect(errorMessage(err)).toBe('已监控');
    }

    // 已归档仓库重复注册 → 恢复监控返回 200
    const restored = await registerLocalRepo(client, '/Users/dev/archive/legacy-tool');
    expect(restored.archived).toBe(false);
    expect(restored.id).toBe(REPO_ID_4);

    const created = await registerLocalRepo(client, '/Users/dev/new-service');
    expect(created.name).toBe('new-service');
    const postCall = transport.calls.find(
      (call) => call.method === 'POST' && call.path === '/api/repos' && call.body?.path === '/Users/dev/new-service',
    );
    expect(postCall?.body).toEqual({ type: 'local', path: '/Users/dev/new-service' });

    const scanned = await scanRepos(client, '/Users/dev/projects');
    expect(scanned.found).toHaveLength(2);
    expect(scanned.registered.map((repo) => repo.name)).toEqual(['alpha-service', 'beta-tools']);

    await deleteRepo(client, created.id);
    expect(transport.repos.find((repo) => repo.id === created.id)?.archived).toBe(true);
    await expect(deleteRepo(client, '99999999-9999-4999-8999-999999999999')).rejects.toMatchObject({
      code: 'REPO_NOT_FOUND',
      status: 404,
    });
  });

  it('filters and paginates events', async () => {
    const transport = createFakeTransport();
    const client = createClient(transport);

    const firstPage = await getEvents(client, REPO_ID_1, { page: 1, pageSize: 5 });
    expect(firstPage.total).toBe(13);
    expect(firstPage.items).toHaveLength(5);
    expect(firstPage.items[0].seq).toBe(13);

    const git = await getEvents(client, REPO_ID_1, { category: 'git', page: 1, pageSize: 50 });
    expect(git.total).toBe(7);
    expect(git.items.every((event) => event.category === 'git')).toBe(true);

    const fetchOnly = await getEvents(client, REPO_ID_1, { action: 'fetch' });
    expect(fetchOnly.total).toBe(1);
    expect(fetchOnly.items[0].action).toBe('fetch');

    const search = await getEvents(client, REPO_ID_1, { q: 'README' });
    expect(search.total).toBe(2);
    expect(search.items[0].filePath).toBe('README.md');

    const ranged = await getEvents(client, REPO_ID_1, {
      from: '2026-12-24T08:55:00.000Z',
      to: '2026-12-24T09:00:00.000Z',
    });
    expect(ranged.items.map((event) => event.seq)).toEqual([13, 12]);

    const secondPage = await getEvents(client, REPO_ID_1, { page: 2, pageSize: 5 });
    expect(secondPage.items[0].seq).toBe(8);
    expect(secondPage.page).toBe(2);
  });

  it('lists files, previews, downloads and reads git history', async () => {
    const transport = createFakeTransport();
    const client = createClient(transport);

    const root = await getFiles(client, REPO_ID_1, '');
    expect(root.some((entry) => entry.name === '.git')).toBe(false);
    expect(root.some((entry) => entry.name === 'src' && entry.type === 'dir')).toBe(true);
    const src = await getFiles(client, REPO_ID_1, 'src');
    expect(src.some((entry) => entry.path === 'src/main.ts')).toBe(true);

    const text = await getFile(client, REPO_ID_1, 'src/main.ts');
    expect(text.kind).toBe('text');
    if (text.kind === 'text') {
      expect(text.content).toContain('preview content');
    }

    const image = await getFile(client, REPO_ID_1, 'assets/logo.png');
    expect(image).toMatchObject({ kind: 'image', contentType: 'image/png' });
    const pdf = await getFile(client, REPO_ID_1, 'assets/spec.pdf');
    expect(pdf).toMatchObject({ kind: 'pdf', contentType: 'application/pdf' });

    const tooLarge = await getFile(client, REPO_ID_1, 'data/big-dump.bin');
    expect(tooLarge).toMatchObject({ kind: 'too_large', limitBytes: 52428800 });
    if (tooLarge.kind === 'too_large') {
      expect(tooLarge.message).toBe('超过 50MB 仅可下载');
    }
    const notPreviewable = await getFile(client, REPO_ID_1, 'assets/icon.svg');
    expect(notPreviewable).toMatchObject({ kind: 'not_previewable' });
    if (notPreviewable.kind === 'not_previewable') {
      expect(notPreviewable.message).toBe('该类型不可预览，仅可下载');
    }

    const blob = await downloadFile(client, REPO_ID_1, 'src/main.ts');
    expect(blob.size).toBeGreaterThan(0);
    expect(fileDownloadUrl(REPO_ID_1, 'src/main.ts')).toBe(
      `/api/repos/${REPO_ID_1}/file/download?path=src%2Fmain.ts`,
    );

    const history = await getHistory(client, REPO_ID_1, 'src/main.ts', VALID_SHA);
    expect(history.kind).toBe('text');
    if (history.kind === 'text') {
      expect(history.content).toContain(`// history src/main.ts @ ${VALID_SHA}`);
    }
    expect(historyDownloadUrl(REPO_ID_1, 'src/main.ts', VALID_SHA)).toBe(
      `/api/repos/${REPO_ID_1}/file/history?path=src%2Fmain.ts&ref=${VALID_SHA}&download=1`,
    );
    await expect(getHistory(client, REPO_ID_1, 'src/main.ts', 'not-a-sha')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 400,
    });
  });

  it('manages credentials without echoing token and gates cloud listing on credentials', async () => {
    const transport = createFakeTransport({ cloudRepos: FIXTURE_CLOUD_REPOS });
    const client = createClient(transport);
    const secret = 'ghp_super_secret_token';

    const created = await saveCredential(client, 'github', secret);
    expect(created.platform).toBe('github');
    expect(created).not.toHaveProperty('token');
    expect(JSON.stringify(created)).not.toContain(secret);
    expect(transport.calls.find((call) => call.path === '/api/credentials')?.body).toEqual({
      platform: 'github',
      token: secret,
    });

    const list = await listCredentials(client);
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(secret);

    await expect(saveCredential(client, 'github', 'another')).rejects.toMatchObject({
      code: 'CREDENTIAL_EXISTS',
      status: 409,
    });
    try {
      await saveCredential(client, 'github', 'another');
    } catch (err) {
      expect(errorMessage(err)).toBe('该平台凭据已存在');
    }

    // 有 github 凭据 → 真实列表
    expect(await listCloudRepos(client, 'github')).toEqual(FIXTURE_CLOUD_REPOS);
    // 无 gitlab 凭据 → 404 CREDENTIAL_NOT_FOUND
    await expect(listCloudRepos(client, 'gitlab')).rejects.toMatchObject({
      code: 'CREDENTIAL_NOT_FOUND',
      status: 404,
    });
    try {
      await listCloudRepos(client, 'gitlab');
    } catch (err) {
      expect(errorMessage(err)).toBe('先添加凭据');
    }

    const gitlab = await saveCredential(client, 'gitlab', 'glpat-secret');
    await deleteCredential(client, created.id);
    expect((await listCredentials(client)).map((item) => item.id)).toEqual([gitlab.id]);
    await expect(deleteCredential(client, created.id)).rejects.toMatchObject({
      code: 'CREDENTIAL_NOT_FOUND',
      status: 404,
    });

    // 删除 github 凭据后，github 列表回到 404 CREDENTIAL_NOT_FOUND
    await expect(listCloudRepos(client, 'github')).rejects.toMatchObject({
      code: 'CREDENTIAL_NOT_FOUND',
      status: 404,
    });
  });

  it('registers cloud repo with credentialId and whitelist', async () => {
    const transport = createFakeTransport();
    const client = createClient(transport);
    const credential = await saveCredential(client, 'github', 'ghp_token');

    const repo = await registerCloudRepo(
      client,
      'github',
      'https://github.com/acme/new-widgets',
      credential.id,
    );
    expect(repo.type).toBe('github');
    expect(repo.remoteUrl).toBe('https://github.com/acme/new-widgets');

    await expect(
      registerCloudRepo(client, 'github', 'https://evil.example/acme/x', credential.id),
    ).rejects.toMatchObject({ code: 'PATH_NOT_ALLOWED', status: 422 });
    await expect(
      registerCloudRepo(client, 'github', 'https://github.com/acme/x', 'missing-cred'),
    ).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND', status: 404 });
  });

  it('lists cloud repos (Phase 4) and maps cloud listing errors', async () => {
    const transport = createFakeTransport({ cloudRepos: FIXTURE_CLOUD_REPOS });
    const client = createClient(transport);
    await saveCredential(client, 'github', 'ghp_token');
    expect(await listCloudRepos(client, 'github')).toEqual(FIXTURE_CLOUD_REPOS);

    // platform 缺失 → 400 VALIDATION_FAILED
    await expect(client.request('/api/cloud/repos')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      status: 400,
    });

    const errorCases: {
      option: { status: number; code: string; details?: Record<string, unknown> };
      expected: string;
    }[] = [
      { option: { status: 401, code: 'CREDENTIAL_INVALID' }, expected: 'token 失效，请删除重加' },
      {
        option: { status: 429, code: 'CLOUD_RATE_LIMITED', details: { retryAfterMs: 60000 } },
        expected: '上游限流，稍后重试（约 60 秒后可重试）',
      },
      { option: { status: 403, code: 'FORBIDDEN' }, expected: '权限不足' },
      { option: { status: 400, code: 'VALIDATION_FAILED' }, expected: '输入格式有误' },
      { option: { status: 404, code: 'CREDENTIAL_NOT_FOUND' }, expected: '先添加凭据' },
    ];
    for (const { option, expected } of errorCases) {
      const failing = createFakeTransport({ cloudReposError: option });
      const failingClient = createClient(failing);
      await saveCredential(failingClient, 'github', 'ghp_token');
      try {
        await listCloudRepos(failingClient, 'github');
        throw new Error('expected listCloudRepos to fail');
      } catch (err) {
        expect(errorMessage(err)).toBe(expected);
      }
    }
  });
});

describe('error mapping', () => {
  it('maps fixed backend error codes to user-facing messages', () => {
    const cases: [string, string][] = [
      ['REPO_ALREADY_EXISTS', '已监控'],
      ['NOT_PREVIEWABLE', '该类型不可预览，仅可下载'],
      ['REPO_ARCHIVED', '已取消监控'],
      ['PATH_NOT_FOUND', '路径无效'],
      ['PATH_NOT_ALLOWED', '路径无效'],
      ['CREDENTIAL_EXISTS', '该平台凭据已存在'],
      ['VALIDATION_FAILED', '输入格式有误'],
      ['REPO_NOT_FOUND', '仓库不存在'],
      ['FORBIDDEN', '权限不足'],
      ['NOT_IMPLEMENTED', '云端集成在 Phase 4 提供'],
      ['CREDENTIAL_NOT_FOUND', '先添加凭据'],
      ['CREDENTIAL_INVALID', 'token 失效，请删除重加'],
      ['CLOUD_RATE_LIMITED', '上游限流，稍后重试'],
    ];
    for (const [code, expected] of cases) {
      expect(errorMessage(new ApiClientError(code, 'raw', 400))).toBe(expected);
    }
    expect(
      errorMessage(new ApiClientError('CLOUD_RATE_LIMITED', 'raw', 429, { retryAfterMs: 45000 })),
    ).toBe('上游限流，稍后重试（约 45 秒后可重试）');
    expect(
      errorMessage(
        new ApiClientError('FILE_TOO_LARGE', 'raw', 413, { limitBytes: 52428800 }),
      ),
    ).toBe('超过 50MB 仅可下载');
    expect(
      errorMessage(new ApiClientError('FILE_TOO_LARGE', 'raw', 413, { limitBytes: 10 * 1024 * 1024 })),
    ).toBe('超过 10MB 仅可下载');
  });

  it('parses JSON error body and falls back to status mapping for non-JSON', async () => {
    const withBody = await toApiClientError(
      new Response(JSON.stringify({ error: { code: 'REPO_ARCHIVED', message: 'archived' } }), {
        status: 410,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(withBody).toMatchObject({ code: 'REPO_ARCHIVED', status: 410 });

    const nonJson = await toApiClientError(new Response('nope', { status: 403 }));
    expect(nonJson).toMatchObject({ code: 'FORBIDDEN', status: 403 });

    const unauthorized = await toApiClientError(new Response('nope', { status: 401 }));
    expect(unauthorized).toMatchObject({ code: 'CREDENTIAL_INVALID', status: 401 });
    const rateLimited = await toApiClientError(new Response('nope', { status: 429 }));
    expect(rateLimited).toMatchObject({ code: 'CLOUD_RATE_LIMITED', status: 429 });
  });

  it('default createClient uses global fetch transport', async () => {
    const fake = createFakeTransport();
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      fake(input, init),
    );
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const client = createClient();
      const repos = await listRepos(client);
      expect(repos).toHaveLength(3);
      expect(fetchSpy).toHaveBeenCalledWith('/api/repos', undefined);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
