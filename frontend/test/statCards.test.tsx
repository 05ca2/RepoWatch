import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createClient } from '../src/api/client';
import type { Transport } from '../src/api/client';
import { Dashboard } from '../src/pages/Dashboard';
import type { Event } from '../src/types';
import { FakeEventSource } from './fakeEventSource';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_EVENTS, REPO_ID_1, REPO_ID_2, REPO_ID_3, REPO_ID_4 } from './fixtures';

const ACTIVE_REPO_IDS = [REPO_ID_1, REPO_ID_2, REPO_ID_3];

function renderDashboard(transport: Transport) {
  const client = createClient(transport);
  return render(
    <MemoryRouter>
      <Dashboard client={client} />
    </MemoryRouter>,
  );
}

describe('Dashboard stat cards', () => {
  beforeEach(() => {
    // 固定本地时区 2026-12-24 12:00，避免 stat-today 跨日漂移
    vi.setSystemTime(new Date(2026, 11, 24, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('aggregates 6 stats from active repos only and ignores archived repo events', async () => {
    const transport = createFakeTransport();
    renderDashboard(transport);

    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('19'));
    const localMidnight = new Date(2026, 11, 24, 0, 0, 0, 0).getTime();
    const expectedToday = FIXTURE_EVENTS.filter(
      (event) => ACTIVE_REPO_IDS.includes(event.repoId) && Date.parse(event.timestamp) >= localMidnight,
    ).length;

    expect(screen.getByTestId('stat-total')).toHaveTextContent('19');
    expect(screen.getByTestId('stat-today')).toHaveTextContent(String(expectedToday));
    expect(screen.getByTestId('stat-file')).toHaveTextContent('6');
    expect(screen.getByTestId('stat-git')).toHaveTextContent('7');
    expect(screen.getByTestId('stat-cloud')).toHaveTextContent('6');
    expect(screen.getByTestId('stat-repos')).toHaveTextContent('活跃 3 · 归档 1');

    // 归档仓库（legacy-tool）事件（2 条）不得计入：否则 total=21 / file=7 / git=8
    expect(FIXTURE_EVENTS.filter((event) => event.repoId === REPO_ID_4).length).toBeGreaterThan(0);
    expect(
      transport.calls.some((call) => call.path.startsWith(`/api/repos/${REPO_ID_4}/events`)),
    ).toBe(false);

    // 请求预算：每活跃仓库 5 次 pageSize=1 统计请求 + 今日 from 为本地 00:00 ISO
    for (const repoId of ACTIVE_REPO_IDS) {
      const statCalls = transport.calls.filter(
        (call) =>
          call.path.startsWith(`/api/repos/${repoId}/events`) &&
          call.path.includes('pageSize=1'),
      );
      expect(statCalls).toHaveLength(5);
    }
    const midnightIso = new Date(2026, 11, 24, 0, 0, 0, 0).toISOString();
    expect(
      transport.calls.some(
        (call) =>
          call.path.includes('pageSize=1') &&
          call.path.includes(`from=${encodeURIComponent(midnightIso)}`),
      ),
    ).toBe(true);

    // Phase 8W §3.4：仓库列表请求去重为唯一一次 includeArchived=1
    const listCalls = transport.calls.filter(
      (call) => call.path.startsWith('/api/repos') && !call.path.includes('/events'),
    );
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0].path).toContain('includeArchived=1');

    // 归档仓库卡片/时间线不展示
    expect(screen.queryByTestId(`repo-card-${REPO_ID_4}`)).not.toBeInTheDocument();
    expect(screen.queryByText('legacy-tool')).not.toBeInTheDocument();

    // Dashboard 不接 SSE
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('degrades a single failing card to "-" without blocking others', async () => {
    const base = createFakeTransport();
    const failing: Transport = (input, init) => {
      const url = String(input);
      if (
        url.startsWith(`/api/repos/${REPO_ID_2}/events`) &&
        url.includes('category=git')
      ) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return base(input, init);
    };
    renderDashboard(failing);

    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('19'));
    expect(screen.getByTestId('stat-git')).toHaveTextContent('-');
    expect(screen.getByTestId('stat-file')).toHaveTextContent('6');
    expect(screen.getByTestId('stat-cloud')).toHaveTextContent('6');
    expect(screen.getByTestId('stat-repos')).toHaveTextContent('活跃 3 · 归档 1');
  });

  it('refreshes stats when clicking the refresh button', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderDashboard(transport);
    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('19'));

    const fresh: Event = {
      id: 'eeeeeeee-eeee-4eee-8eee-000000000099',
      repoId: REPO_ID_1,
      seq: 99,
      timestamp: '2026-12-24T09:50:00.000Z',
      category: 'file',
      action: 'modify',
      filePath: 'src/main.ts',
      source: 'local-fs',
      detail: { action: 'modify', sizeBytes: 2600, isBinary: false },
    };
    transport.events.push(fresh);

    await user.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('20'));
    expect(screen.getByTestId('stat-file')).toHaveTextContent('7');
  });

  it('uses the existing repo list request and stat queries through injected transport only', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const transport = createFakeTransport();
    renderDashboard(transport);
    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('19'));
    expect(fetchSpy).not.toHaveBeenCalled();
    const listCalls = transport.calls.filter(
      (call) => call.path.startsWith('/api/repos') && !call.path.includes('/events'),
    );
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0].path).toBe('/api/repos?includeArchived=1');
  });

  it('shows "-" for all stat cards when the archived repo list request fails', async () => {
    const base = createFakeTransport();
    const failing: Transport = (input, init) => {
      const url = String(input);
      if (url === '/api/repos?includeArchived=1') {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      return base(input, init);
    };
    renderDashboard(failing);
    await waitFor(() => expect(screen.getByTestId('stat-total')).toHaveTextContent('-'));
    expect(screen.getByTestId('stat-today')).toHaveTextContent('-');
    expect(screen.getByTestId('stat-repos')).toHaveTextContent('-');
    // 列表请求失败时页面展示错误提示，不渲染仓库卡片（Phase 8W 合并为单一请求后无备用列表）
    expect(await screen.findByRole('alert')).toHaveTextContent('加载失败');
    expect(screen.queryByTestId(`repo-card-${REPO_ID_1}`)).not.toBeInTheDocument();
  });
});
