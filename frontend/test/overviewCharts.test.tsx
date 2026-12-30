import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createClient } from '../src/api/client';
import { OverviewCharts } from '../src/components/OverviewCharts';
import type { Event } from '../src/types';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1, REPO_ID_2 } from './fixtures';

function makeEvent(index: number, date: Date, category: Event['category'] = 'file'): Event {
  const action: Event['action'] =
    category === 'file' ? 'add' : category === 'git' ? 'commit' : category === 'cloud' ? 'cloud_push' : 'task_run';
  const detail: Event['detail'] =
    category === 'file'
      ? { action: 'add', sizeBytes: 100, isBinary: false }
      : category === 'git'
        ? {
            action: 'commit',
            commitHash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
            message: 'feat',
            author: 'alice',
            branch: 'main',
            filesChanged: 1,
            insertions: 1,
            deletions: 0,
          }
        : category === 'cloud'
          ? {
              action: 'cloud_push',
              ref: 'refs/heads/main',
              beforeHash: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
              afterHash: 'b1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b1',
              commitCount: 1,
              pusher: 'bob',
            }
          : {
              action: 'task_run',
              taskId: '80000000-0000-4000-8000-000000000001',
              taskName: '每日 AI 资讯',
              runId: '81000000-0000-4000-8000-000000000001',
              status: 'success',
              commitHash: null,
              exitCode: 0,
            };
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-0000000000${String(index).padStart(2, '0')}`,
    repoId: index % 2 === 0 ? REPO_ID_1 : REPO_ID_2,
    seq: index,
    timestamp: date.toISOString(),
    category,
    action,
    filePath: category === 'file' ? 'README.md' : undefined,
    source: category === 'cloud' ? 'github' : category === 'task' ? 'task-scheduler' : 'local-fs',
    detail,
  };
}

function renderCharts(transport = createFakeTransport()) {
  const client = createClient(transport);
  return render(<OverviewCharts client={client} />);
}

describe('OverviewCharts / Phase 12', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 30, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches 30-day stats and renders trend bars, heatmap, categories and Top 5', async () => {
    const events: Event[] = [
      makeEvent(1, new Date(2026, 11, 29, 10, 0, 0), 'file'),
      makeEvent(2, new Date(2026, 11, 29, 11, 0, 0), 'git'),
      makeEvent(3, new Date(2026, 11, 29, 12, 0, 0), 'cloud'),
      makeEvent(4, new Date(2026, 11, 29, 13, 0, 0), 'task'),
      makeEvent(5, new Date(2026, 11, 20, 10, 0, 0), 'file'),
    ];
    const transport = createFakeTransport({ events });
    renderCharts(transport);

    expect(await screen.findByTestId('trend-bars')).toHaveAttribute(
      'aria-label',
      '近 30 天事件趋势',
    );
    expect(transport.calls.some((call) => call.path === '/api/stats/overview?days=30')).toBe(true);
    expect(screen.getAllByTestId('trend-bar')).toHaveLength(30);
    expect(screen.getAllByTestId('heatmap-cell')).toHaveLength(30);

    const peak = screen
      .getAllByTestId('heatmap-cell')
      .find((cell) => cell.getAttribute('data-date') === '2026-12-29');
    expect(peak).toHaveAttribute('data-count', '4');
    expect(peak).toHaveAttribute('data-level', '4');
    const low = screen
      .getAllByTestId('heatmap-cell')
      .find((cell) => cell.getAttribute('data-date') === '2026-12-20');
    expect(low).toHaveAttribute('data-count', '1');
    expect(low).toHaveAttribute('data-level', '1');
    const empty = screen
      .getAllByTestId('heatmap-cell')
      .find((cell) => cell.getAttribute('data-date') === '2026-12-01');
    expect(empty).toHaveAttribute('data-level', '0');
    const bar = screen.getAllByTestId('trend-bar').find((el) => el.getAttribute('data-date') === '2026-12-29');
    expect(bar).toHaveAttribute('data-count', '4');
    expect(bar).toHaveAttribute('title', '2026-12-29：4 条');

    expect(screen.getByTestId('category-row-file')).toHaveTextContent('40%');
    for (const key of ['git', 'cloud', 'task']) {
      expect(screen.getByTestId(`category-row-${key}`)).toHaveTextContent('20%');
    }
    expect(screen.getByTestId(`top-repo-${REPO_ID_1}`)).toBeInTheDocument();
    expect(screen.getByTestId(`top-repo-${REPO_ID_2}`)).toBeInTheDocument();
    // 不得与统计卡「刷新」按钮冲突
    expect(screen.queryByRole('button', { name: '刷新' })).not.toBeInTheDocument();
  });

  it('switches to 7 days and re-requests overview', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderCharts(transport);
    await screen.findByTestId('trend-bars');
    expect(screen.getByTestId('overview-days-30')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByTestId('overview-days-7'));
    await waitFor(() =>
      expect(transport.calls.filter((call) => call.path === '/api/stats/overview?days=7')).toHaveLength(1),
    );
    expect(screen.getByTestId('overview-days-7')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('trend-bars')).toHaveAttribute('aria-label', '近 7 天事件趋势');
    expect(screen.getAllByTestId('trend-bar')).toHaveLength(7);
    expect(screen.getAllByTestId('heatmap-cell')).toHaveLength(7);
  });

  it('shows loading state and supports error alert with retry', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ statsDelayMs: 80 });
    renderCharts(transport);
    expect(screen.getByTestId('overview-loading')).toHaveTextContent('加载中…');
    await screen.findByTestId('trend-bars');

    const errorTransport = createFakeTransport({
      statsOverviewError: { status: 500, code: 'INTERNAL_ERROR', message: 'boom' },
    });
    const second = renderCharts(errorTransport);
    expect(await screen.findByRole('alert')).toHaveTextContent('服务内部错误');
    const retry = within(screen.getByRole('alert')).getByRole('button', { name: '重试' });
    const before = errorTransport.calls.filter((call) => call.path.startsWith('/api/stats/overview')).length;
    await user.click(retry);
    await waitFor(() =>
      expect(
        errorTransport.calls.filter((call) => call.path.startsWith('/api/stats/overview')).length,
      ).toBeGreaterThan(before),
    );
    second.unmount();
  });

  it('shows empty Top 5 state and 0% categories for empty database', async () => {
    renderCharts(createFakeTransport({ events: [] }));
    expect(await screen.findByText('暂无仓库活动')).toBeInTheDocument();
    expect(screen.getByTestId('category-row-file')).toHaveTextContent('0（0%）');
    expect(screen.queryByTestId('top-repos')).not.toBeInTheDocument();
  });
});
