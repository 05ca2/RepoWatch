import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_CLOUD_REPOS, REPO_ID_1, REPO_ID_4 } from './fixtures';
import { ReposManage } from '../src/pages/ReposManage';

describe('ReposManage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers local repo, scans parent directory and maps validation errors', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const registeredSection = screen.getByRole('region', { name: '已注册仓库' });
    await within(registeredSection).findByText('repo-watch');

    const localInput = screen.getByLabelText('本地路径');
    await user.type(localInput, '/Users/dev/new-service');
    await user.click(screen.getByRole('button', { name: '注册本地仓库' }));
    expect(await within(registeredSection).findByText('new-service')).toBeInTheDocument();
    expect(transport.calls.some((call) => call.method === 'POST' && call.path === '/api/repos')).toBe(true);

    await user.clear(localInput);
    await user.type(localInput, '/Users/dev/projects/repo-watch');
    await user.click(screen.getByRole('button', { name: '注册本地仓库' }));
    expect(await screen.findByText('已监控')).toBeInTheDocument();

    await user.clear(localInput);
    await user.type(localInput, 'relative/path');
    await user.click(screen.getByRole('button', { name: '注册本地仓库' }));
    expect(await screen.findByText('输入格式有误')).toBeInTheDocument();

    await user.clear(localInput);
    await user.type(localInput, '/Users/dev/projects');
    await user.click(screen.getByRole('button', { name: '扫描父目录' }));
    const result = await screen.findByTestId('scan-result');
    expect(result).toHaveTextContent('发现 2 个仓库');
    expect(result).toHaveTextContent('已注册 2 个仓库');
    expect(await within(registeredSection).findByText('alpha-service')).toBeInTheDocument();
    expect(within(registeredSection).getByText('beta-tools')).toBeInTheDocument();
  });

  it('saves credential, lists cloud repos sorted, greys registered and registers selected', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ cloudRepos: FIXTURE_CLOUD_REPOS });
    const client = createClient(transport);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

    render(<ReposManage client={client} />);
    // 无凭据引导
    expect(await screen.findByTestId('cloud-no-credential')).toHaveTextContent('尚未添加凭据');
    expect(screen.getByRole('button', { name: '列出云端仓库' })).toBeDisabled();

    const tokenInput = screen.getByLabelText('访问令牌（PAT）');
    expect(tokenInput).toHaveAttribute('type', 'password');
    expect(tokenInput).toHaveAttribute('autocomplete', 'off');
    expect(screen.getByTestId('token-hint')).toHaveTextContent('仅存本机，永不上传');

    const secret = 'ghp_secret_token_value';
    await user.type(tokenInput, secret);
    await user.click(screen.getByRole('button', { name: '保存凭据' }));

    expect(await screen.findByTestId('credential-meta')).toHaveTextContent('github');
    expect(tokenInput).toHaveValue('');
    expect(document.body.textContent).not.toContain(secret);
    expect(
      transport.calls.find((call) => call.method === 'POST' && call.path === '/api/credentials')?.body,
    ).toEqual({ platform: 'github', token: secret });
    expect(
      transport.calls.some((call) => call.path === '/api/cloud/repos?platform=github'),
    ).toBe(true);

    // 有凭据后自动拉取云端仓库，按 name 排序
    await screen.findByTestId('cloud-repo-acme/api');
    const items = screen.getAllByTestId(/^cloud-repo-/);
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual([
      'cloud-repo-acme/api',
      'cloud-repo-acme/widgets',
      'cloud-repo-acme/zero',
    ]);

    // 已注册（acme/widgets）置灰禁用，其余可勾选
    const registeredItem = within(screen.getByTestId('cloud-repo-acme/widgets'));
    expect(registeredItem.getByTestId('cloud-registered')).toHaveTextContent('已注册');
    expect(registeredItem.getByRole('checkbox')).toBeDisabled();
    const apiItem = within(screen.getByTestId('cloud-repo-acme/api'));
    expect(apiItem.queryByTestId('cloud-registered')).not.toBeInTheDocument();
    expect(apiItem.getByRole('checkbox')).toBeEnabled();

    // 勾选 api + zero 并逐个注册
    await user.click(apiItem.getByRole('checkbox'));
    await user.click(within(screen.getByTestId('cloud-repo-acme/zero')).getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: '添加选中仓库' }));
    await waitFor(() =>
      expect(
        transport.calls.filter((call) => call.method === 'POST' && call.path === '/api/repos'),
      ).toHaveLength(2),
    );
    const registerBodies = transport.calls
      .filter((call) => call.method === 'POST' && call.path === '/api/repos')
      .map((call) => call.body);
    expect(registerBodies).toEqual([
      {
        type: 'github',
        remoteUrl: 'https://github.com/acme/api',
        credentialId: transport.credentials[0].id,
      },
      {
        type: 'github',
        remoteUrl: 'https://github.com/acme/zero',
        credentialId: transport.credentials[0].id,
      },
    ]);
    await waitFor(() =>
      expect(within(screen.getByTestId('cloud-repo-acme/api')).getByTestId('cloud-registered')).toBeInTheDocument(),
    );
    expect(within(screen.getByTestId('cloud-repo-acme/api')).getByRole('checkbox')).toBeDisabled();

    // 重复保存同平台凭据 → 409 CREDENTIAL_EXISTS
    await user.type(tokenInput, 'another_token');
    await user.click(screen.getByRole('button', { name: '保存凭据' }));
    expect(await screen.findByText('该平台凭据已存在')).toBeInTheDocument();

    expect(logSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  const cloudErrorCases: [string, number, string, Record<string, unknown> | undefined][] = [
    ['CREDENTIAL_NOT_FOUND', 404, '先添加凭据', undefined],
    ['CREDENTIAL_INVALID', 401, 'token 失效，请删除重加', undefined],
    ['CLOUD_RATE_LIMITED', 429, '上游限流，稍后重试（约 45 秒后可重试）', { retryAfterMs: 45000 }],
    ['FORBIDDEN', 403, '权限不足', undefined],
    ['VALIDATION_FAILED', 400, '输入格式有误', undefined],
  ];

  it.each(cloudErrorCases)(
    'shows cloud error hint for %s',
    async (code, status, expected, details) => {
      const user = userEvent.setup();
      const transport = createFakeTransport({
        cloudReposError: { status, code, details },
      });
      const client = createClient(transport);
      render(<ReposManage client={client} />);
      await user.type(screen.getByLabelText('访问令牌（PAT）'), 'ghp_token');
      await user.click(screen.getByRole('button', { name: '保存凭据' }));
      const alert = await screen.findByTestId('cloud-error');
      expect(alert).toHaveTextContent(expected);
      expect(alert).not.toHaveTextContent('Phase 4');
    },
  );

  it('lists and deletes credentials, clears token on platform switch', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const tokenInput = screen.getByLabelText('访问令牌（PAT）');
    await user.type(tokenInput, 'ghp_token');
    await user.click(screen.getByRole('button', { name: '保存凭据' }));
    const credentialId = transport.credentials[0].id;
    const credentialItem = await screen.findByTestId(`credential-${credentialId}`);
    expect(credentialItem).toHaveTextContent('github');
    expect(credentialItem).not.toHaveTextContent('ghp_token');

    // 切换平台清空 token 与当前凭据展示
    await user.selectOptions(screen.getByLabelText('平台'), 'gitlab');
    expect(tokenInput).toHaveValue('');
    expect(screen.queryByTestId('credential-meta')).not.toBeInTheDocument();
    expect(screen.getByTestId('cloud-no-credential')).toBeInTheDocument();
    // 凭据列表仍展示已保存的 github 凭据
    expect(screen.getByTestId(`credential-${credentialId}`)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '删除凭据 github' }));
    await waitFor(() =>
      expect(screen.queryByTestId(`credential-${credentialId}`)).not.toBeInTheDocument(),
    );
    expect(screen.getByText('暂无凭据')).toBeInTheDocument();
    expect(
      transport.calls.some(
        (call) => call.method === 'DELETE' && call.path === `/api/credentials/${credentialId}`,
      ),
    ).toBe(true);
  });

  it('shows active/archived split and soft-deletes repos', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    const client = createClient(transport);
    render(<ReposManage client={client} />);

    const archivedItem = await screen.findByTestId(`manage-repo-${REPO_ID_4}`);
    expect(within(archivedItem).getByTestId('archived-badge')).toBeInTheDocument();
    expect(within(archivedItem).queryByRole('button')).not.toBeInTheDocument();

    const activeItem = await screen.findByTestId(`manage-repo-${REPO_ID_1}`);
    expect(within(activeItem).queryByTestId('archived-badge')).not.toBeInTheDocument();
    await user.click(within(activeItem).getByRole('button', { name: '删除 repo-watch' }));

    await waitFor(() =>
      expect(
        within(screen.getByTestId(`manage-repo-${REPO_ID_1}`)).getByTestId('archived-badge'),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByTestId(`manage-repo-${REPO_ID_1}`)).queryByRole('button'),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId(`manage-repo-${REPO_ID_1}`)).toHaveTextContent('repo-watch');
  });
});
