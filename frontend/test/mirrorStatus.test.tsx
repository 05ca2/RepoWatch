import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { RepoDetail } from '../src/pages/RepoDetail';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1, REPO_ID_2 } from './fixtures';

function renderRepoDetail(repoId: string, transport = createFakeTransport()) {
  const client = createClient(transport);
  render(
    <MemoryRouter initialEntries={[`/repos/${repoId}`]}>
      <Routes>
        <Route path="/repos/:id" element={<RepoDetail client={client} />} />
      </Routes>
    </MemoryRouter>,
  );
  return { client, transport };
}

describe('RepoDetail mirror status', () => {
  it('shows ready badge, lastSyncedAt and sync button for cloud repos, and syncs on click', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      mirrorStatus: { status: 'ready', lastSyncedAt: '2026-12-24T09:25:00.000Z' },
    });
    renderRepoDetail(REPO_ID_2, transport);

    await waitFor(() =>
      expect(screen.getByTestId('mirror-status')).toHaveTextContent('镜像就绪'),
    );
    expect(screen.getByTestId('mirror-last-synced')).toHaveTextContent('2026-12-24 09:25:00');
    expect(screen.queryByTestId('mirror-file-notice')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('mirror-sync-button'));
    await waitFor(() =>
      expect(
        transport.calls.some(
          (call) =>
            call.method === 'POST' && call.path === `/api/repos/${REPO_ID_2}/mirror/sync`,
        ),
      ).toBe(true),
    );
  });

  it('shows syncing badge and file area notice', async () => {
    const transport = createFakeTransport({
      mirrorStatus: { status: 'syncing', lastSyncedAt: null },
    });
    renderRepoDetail(REPO_ID_2, transport);

    await waitFor(() =>
      expect(screen.getByTestId('mirror-status')).toHaveTextContent('镜像同步中'),
    );
    expect(screen.getByTestId('mirror-file-notice')).toHaveTextContent(
      '镜像同步中，文件列表暂不可用，请稍后再试',
    );
  });

  it('shows error badge with message and file area notice', async () => {
    const transport = createFakeTransport({
      mirrorStatus: {
        status: 'error',
        lastSyncedAt: '2026-12-24T09:20:00.000Z',
        message: '仅支持公开仓库镜像',
      },
    });
    renderRepoDetail(REPO_ID_2, transport);

    await waitFor(() =>
      expect(screen.getByTestId('mirror-status')).toHaveTextContent('镜像同步失败'),
    );
    expect(screen.getByTestId('mirror-error')).toHaveTextContent('仅支持公开仓库镜像');
    expect(screen.getByTestId('mirror-file-notice')).toHaveTextContent('仅支持公开仓库镜像');
  });

  it('does not render mirror status for local repos', async () => {
    const transport = createFakeTransport();
    renderRepoDetail(REPO_ID_1, transport);

    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(screen.queryByTestId('mirror-status')).not.toBeInTheDocument();
    expect(
      transport.calls.some((call) => call.path === `/api/repos/${REPO_ID_1}/mirror`),
    ).toBe(false);
  });
});
