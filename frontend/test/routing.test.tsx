import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App';
import layoutCss from '../src/styles/layout.module.css?raw';
import { FakeEventSource } from './fakeEventSource';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1, REPO_ID_2, REPO_ID_3, REPO_ID_4 } from './fixtures';

function installFetchStub() {
  const transport = createFakeTransport();
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    transport(input, init),
  );
  vi.stubGlobal('fetch', fetchSpy);
  return { transport, fetchSpy };
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders Dashboard with repo cards and merged global timeline', async () => {
    const { fetchSpy } = installFetchStub();
    renderAt('/');
    expect(screen.getByRole('heading', { name: '仓库概览' })).toBeInTheDocument();
    expect(await screen.findByTestId(`repo-card-${REPO_ID_1}`)).toBeInTheDocument();
    const card = within(screen.getByTestId(`repo-card-${REPO_ID_1}`));
    expect(card.getByText('repo-watch')).toBeInTheDocument();
    expect(card.getByText('本地')).toBeInTheDocument();
    expect(card.getByText('运行中')).toBeInTheDocument();
    expect(card.getByText(/2026-12-24 09:30:00/)).toBeInTheDocument();
    expect(card.queryByTestId('sync-cloud')).not.toBeInTheDocument();
    // 云端仓库展示云端轮询标签与同步状态
    const cloudCard = within(screen.getByTestId(`repo-card-${REPO_ID_2}`));
    expect(cloudCard.getByTestId('sync-cloud')).toHaveTextContent('云端轮询');
    expect(cloudCard.getByText('运行中')).toBeInTheDocument();
    const errorCard = within(screen.getByTestId(`repo-card-${REPO_ID_3}`));
    expect(errorCard.getByText('异常')).toBeInTheDocument();
    expect(errorCard.getByTestId('last-synced')).toHaveTextContent('尚未同步');
    // 默认不展示已归档仓库
    expect(screen.queryByText('legacy-tool')).not.toBeInTheDocument();

    // 全局时间线按 timestamp 合并排序：seq19 (repo3, 09:22) 在 seq18 (repo2, 09:20) 之前
    await screen.findByText('#19');
    const list = screen.getByRole('list', { name: '事件列表' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('#19');
    expect(items[1]).toHaveTextContent('#18');
    expect(fetchSpy).toHaveBeenCalledWith('/api/repos?includeArchived=1', undefined);
    expect(fetchSpy).toHaveBeenCalledWith('/api/status', undefined);
  });

  it('removes duplicate topbar brand, keeps sidebar brand, and right-aligns topbar actions', async () => {
    installFetchStub();
    renderAt('/');
    await screen.findByTestId(`repo-card-${REPO_ID_1}`);

    // 顶栏不再出现 "Repo Watch" 文本，设置入口（齿轮）仍在
    const header = document.querySelector('header');
    expect(header).not.toBeNull();
    expect(within(header as HTMLElement).queryByText('Repo Watch')).not.toBeInTheDocument();
    expect(within(header as HTMLElement).getByRole('button', { name: '打开设置' })).toBeInTheDocument();
    // 品牌只保留在侧边栏
    expect(screen.getByRole('link', { name: 'Repo Watch 首页' })).toBeInTheDocument();

    // 齿轮靠右：.topbarActions 带 margin-left: auto
    const actionsBlock = /\.topbarActions\s*\{([^}]*)\}/.exec(layoutCss)?.[1] ?? '';
    expect(actionsBlock).toMatch(/margin-left:\s*auto/);
    expect(layoutCss).not.toContain('.topbarBrand');
  });

  it('renders RepoDetail route with native EventSource', async () => {
    installFetchStub();
    renderAt(`/repos/${REPO_ID_1}`);
    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(await screen.findByTestId('file-tree')).toBeInTheDocument();
    // Phase 12：Layout 的通知中心建立一条全局 SSE + RepoDetail 一条页面 SSE
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[0].url).toBe('/api/events/stream');
    expect(FakeEventSource.instances[1].url).toBe('/api/events/stream');
    act(() => FakeEventSource.instances[0].emitOpen());
    expect(screen.getByTestId('stream-state')).toHaveTextContent('实时连接正常');
  });

  it('renders ReposManage route with archived repo', async () => {
    installFetchStub();
    renderAt('/manage');
    expect(screen.getByRole('heading', { name: '仓库管理' })).toBeInTheDocument();
    const archived = await screen.findByTestId(`manage-repo-${REPO_ID_4}`);
    expect(within(archived).getByTestId('archived-badge')).toBeInTheDocument();
  });

  it('renders Manual route at /manual with sidebar highlight', () => {
    installFetchStub();
    renderAt('/manual');
    expect(screen.getByTestId('manual-page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '用户手册' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'CLI 命令' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '手册' })).toHaveAttribute('aria-current', 'page');
  });

  it('renders /automation/console and redirects /tasks and /automation to it', async () => {
    installFetchStub();
    const { unmount } = renderAt('/automation/console');
    expect(screen.getByRole('heading', { level: 1, name: '总控制台' })).toBeInTheDocument();
    expect(await screen.findByTestId('tasks-page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '总控制台' })).toHaveAttribute('aria-current', 'page');
    unmount();

    const second = renderAt('/tasks');
    expect(screen.getByRole('heading', { level: 1, name: '总控制台' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '总控制台' })).toHaveAttribute('aria-current', 'page');
    second.unmount();

    renderAt('/automation');
    expect(screen.getByRole('heading', { level: 1, name: '总控制台' })).toBeInTheDocument();
  });

  it('renders /automation/agents with sidebar highlight', async () => {
    installFetchStub();
    renderAt('/automation/agents');
    expect(screen.getByRole('heading', { level: 1, name: '智能体面板' })).toBeInTheDocument();
    expect(await screen.findByTestId('agents-page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '智能体面板' })).toHaveAttribute('aria-current', 'page');
  });

  it('renders /repos catalog with archived repo and keeps /repos/:id on RepoDetail', async () => {
    installFetchStub();
    const { unmount } = renderAt('/repos');
    expect(screen.getByRole('heading', { level: 1, name: '仓库目录' })).toBeInTheDocument();
    expect(await screen.findByTestId(`catalog-repo-${REPO_ID_4}`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');
    unmount();

    renderAt(`/repos/${REPO_ID_1}`);
    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');
  });

  it('renders /settings with sidebar highlight and topbar command palette + notification bell', async () => {
    installFetchStub();
    renderAt('/settings');
    expect(screen.getByRole('heading', { level: 1, name: '设置' })).toBeInTheDocument();
    expect(await screen.findByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '设置' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '打开命令面板' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '通知中心' })).toBeInTheDocument();
    expect(screen.getByTestId('toast-host')).toBeInTheDocument();
  });

  it('renders /automation/console/runs/:taskId/:runId with 运行详情 h1, error state and console highlight', async () => {
    installFetchStub();
    const TASK_ID = '80000000-0000-4000-8000-000000000001';
    const RUN_ID = '81000000-0000-4000-8000-000000000001';
    renderAt(`/automation/console/runs/${TASK_ID}/${RUN_ID}`);
    expect(screen.getByRole('heading', { level: 1, name: '运行详情' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '返回总控制台' })).toBeInTheDocument();
    // fake transport 无此任务 → 404 TASK_NOT_FOUND → role=alert + 重试
    const alert = await screen.findByTestId('run-detail-load-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('run-detail-retry')).toBeInTheDocument();
    // 侧边栏「总控制台」保持激活
    expect(screen.getByRole('link', { name: '总控制台' })).toHaveAttribute('aria-current', 'page');
  });
});
