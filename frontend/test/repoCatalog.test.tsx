import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { Sidebar } from '../src/components/Sidebar';
import { RepoCatalog } from '../src/pages/RepoCatalog';
import { RepoDetail } from '../src/pages/RepoDetail';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1, REPO_ID_2, REPO_ID_3, REPO_ID_4 } from './fixtures';

function renderCatalog(transport = createFakeTransport(), initialPath = '/repos') {
  const client = createClient(transport);
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Sidebar />
      <Routes>
        <Route path="/repos" element={<RepoCatalog client={client} />} />
        <Route path="/repos/:id" element={<RepoDetail client={client} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RepoCatalog / Phase 10c', () => {
  it('lists all repos including archived with type, watcher state, path and last sync', async () => {
    renderCatalog();

    expect(screen.getByRole('heading', { level: 1, name: '仓库目录' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');

    const local = await screen.findByTestId(`catalog-repo-${REPO_ID_1}`);
    expect(within(local).getByRole('link', { name: 'repo-watch' })).toHaveAttribute(
      'href',
      `/repos/${REPO_ID_1}`,
    );
    expect(within(local).getByText('本地')).toBeInTheDocument();
    expect(within(local).getByText('运行中')).toBeInTheDocument();
    expect(within(local).getByText('活跃')).toBeInTheDocument();
    expect(within(local).getByText('/Users/dev/projects/repo-watch')).toBeInTheDocument();
    expect(within(local).getByText('上次同步：2026-12-24 09:30:00')).toBeInTheDocument();

    const github = screen.getByTestId(`catalog-repo-${REPO_ID_2}`);
    expect(within(github).getByText('GitHub')).toBeInTheDocument();
    expect(within(github).getByText('https://github.com/acme/widgets')).toBeInTheDocument();
    expect(within(github).getByText('云端轮询')).toBeInTheDocument();

    const errorRepo = screen.getByTestId(`catalog-repo-${REPO_ID_3}`);
    expect(within(errorRepo).getByText('GitLab')).toBeInTheDocument();
    expect(within(errorRepo).getByText('异常')).toBeInTheDocument();

    const archived = screen.getByTestId(`catalog-repo-${REPO_ID_4}`);
    expect(within(archived).getByText('已归档')).toBeInTheDocument();
    expect(within(archived).getByTestId(`catalog-archived-${REPO_ID_4}`)).toBeInTheDocument();
    expect(within(archived).getByText('已停止')).toBeInTheDocument();
  });

  it('navigates into RepoDetail when clicking a repo name', async () => {
    const user = userEvent.setup();
    renderCatalog();

    const link = await screen.findByRole('link', { name: 'repo-watch' });
    await user.click(link);
    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(await screen.findByTestId('file-tree')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows empty state and error state', async () => {
    const empty = renderCatalog(createFakeTransport({ repos: [] }));
    expect(await screen.findByText('暂无仓库')).toBeInTheDocument();
    empty.unmount();

    renderCatalog(
      createFakeTransport({
        reposError: { status: 500, code: 'INTERNAL_ERROR', message: 'boom' },
      }),
    );
    expect(await screen.findByTestId('repo-catalog-error')).toHaveTextContent('加载失败：服务内部错误');
  });

  it('reloads repos and status on refresh', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderCatalog(transport);

    await screen.findByTestId(`catalog-repo-${REPO_ID_1}`);
    const beforeRepos = transport.calls.filter((call) => call.path === '/api/repos?includeArchived=1');
    const beforeStatus = transport.calls.filter((call) => call.path === '/api/status');
    expect(beforeRepos).toHaveLength(1);
    expect(beforeStatus).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '刷新' }));
    await screen.findByTestId(`catalog-repo-${REPO_ID_1}`);
    expect(transport.calls.filter((call) => call.path === '/api/repos?includeArchived=1')).toHaveLength(2);
    expect(transport.calls.filter((call) => call.path === '/api/status')).toHaveLength(2);
  });
});
