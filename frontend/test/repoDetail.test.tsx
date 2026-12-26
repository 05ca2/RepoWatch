import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { FakeEventSource } from './fakeEventSource';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';
import { RepoDetail } from '../src/pages/RepoDetail';
import type { Event } from '../src/types';

function renderRepoDetail(transport = createFakeTransport()) {
  const client = createClient(transport);
  render(
    <MemoryRouter initialEntries={[`/repos/${REPO_ID_1}`]}>
      <Routes>
        <Route path="/repos/:id" element={<RepoDetail client={client} />} />
      </Routes>
    </MemoryRouter>,
  );
  return { client, transport };
}

function eventListItems() {
  const list = screen.getByRole('list', { name: '事件列表' });
  return within(list).getAllByRole('listitem');
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function makeEvent(overrides: Partial<Event> & { seq: number }): Event {
  return {
    id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(overrides.seq).padStart(12, '0')}`,
    repoId: REPO_ID_1,
    timestamp: '2026-12-24T09:40:00.000Z',
    category: 'file',
    action: 'modify',
    filePath: 'src/main.ts',
    source: 'local-fs',
    detail: { action: 'modify', sizeBytes: 2600, isBinary: false },
    ...overrides,
  };
}

describe('RepoDetail', () => {
  it('loads repo info from real endpoints, event stream and pagination', async () => {
    const { transport } = renderRepoDetail();
    expect(await screen.findByRole('heading', { name: 'repo-watch' })).toBeInTheDocument();
    expect(screen.getByTestId('last-synced')).toHaveTextContent('2026-12-24 09:30:00');
    expect(screen.getByTestId('stream-state')).toHaveTextContent('实时连接中…');
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/events/stream');

    await waitFor(() => expect(screen.getByText(/第 1 \/ 3 页（共 13 条）/)).toBeInTheDocument());
    expect(eventListItems()).toHaveLength(5);
    expect(eventListItems()[0]).toHaveTextContent('#13');
    expect(screen.queryByText('feat: add event store')).not.toBeInTheDocument();
    expect(transport.calls.some((call) => call.path.startsWith('/api/repos/'))).toBe(true);
    expect(transport.calls.some((call) => call.path === '/api/status')).toBe(true);
  });

  it('filters by category, action, filePath search, time range and paginates', async () => {
    const user = userEvent.setup();
    const { transport } = renderRepoDetail();
    await waitFor(() => expect(screen.getByText(/共 13 条/)).toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText('分类'), 'git');
    await waitFor(() => expect(screen.getByText(/共 7 条/)).toBeInTheDocument());
    expect(eventListItems()[0]).toHaveTextContent('#11');
    expect(transport.calls.some((call) => call.path.includes('category=git'))).toBe(true);

    await user.selectOptions(screen.getByLabelText('动作'), 'fetch');
    await waitFor(() => expect(screen.getByText(/共 1 条/)).toBeInTheDocument());
    expect(eventListItems()[0]).toHaveTextContent('获取');
    expect(screen.getByText(/第 1 \/ 1 页/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('分类'), '');
    await user.selectOptions(screen.getByLabelText('动作'), '');
    await waitFor(() => expect(screen.getByText(/共 13 条/)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(screen.getByText(/第 2 \/ 3 页/)).toBeInTheDocument());
    expect(eventListItems()[0]).toHaveTextContent('#8');

    await user.click(screen.getByRole('button', { name: '上一页' }));
    await waitFor(() => expect(screen.getByText(/第 1 \/ 3 页/)).toBeInTheDocument());

    await user.type(screen.getByLabelText('文件路径搜索'), 'README');
    await waitFor(() => expect(screen.getByText(/共 2 条/)).toBeInTheDocument());
    expect(eventListItems()).toHaveLength(2);
    expect(eventListItems()[0]).toHaveTextContent('README.md');

    await user.clear(screen.getByLabelText('文件路径搜索'));
    await waitFor(() => expect(screen.getByText(/共 13 条/)).toBeInTheDocument());
    await user.type(screen.getByLabelText('开始时间'), toLocalInput('2026-12-24T08:55:00.000Z'));
    await user.type(screen.getByLabelText('结束时间'), toLocalInput('2026-12-24T09:00:00.000Z'));
    await waitFor(() => expect(screen.getByText(/共 2 条/)).toBeInTheDocument());
    expect(eventListItems()[0]).toHaveTextContent('#13');
    expect(eventListItems()[1]).toHaveTextContent('#12');
  });

  it('inserts matching SSE events on page 1, dedupes by seq and counts non-matching events', async () => {
    const user = userEvent.setup();
    renderRepoDetail();
    await waitFor(() => expect(screen.getByText(/共 13 条/)).toBeInTheDocument());

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emitOpen();
    });
    expect(screen.getByTestId('stream-state')).toHaveTextContent('实时连接正常');

    const firstEvent = makeEvent({ seq: 20 });
    act(() => {
      source.emitRepoEvent(firstEvent);
    });
    await waitFor(() => expect(eventListItems()[0]).toHaveTextContent('#20'));
    expect(eventListItems()[0]).toHaveTextContent('src/main.ts');
    expect(screen.getByTestId('last-synced')).toHaveTextContent('2026-12-24 09:40:00');
    expect(eventListItems()).toHaveLength(6);

    // seq <= lastSeq 的重复事件丢弃
    act(() => {
      source.emitRepoEvent(firstEvent);
      source.emitRepoEvent(makeEvent({ seq: 19 }));
    });
    expect(eventListItems()).toHaveLength(6);
    expect(screen.queryByTestId('new-events-hint')).not.toBeInTheDocument();

    // 切换到 git 分类后，不匹配的 file 事件只计数不插入
    await user.selectOptions(screen.getByLabelText('分类'), 'git');
    await waitFor(() => expect(screen.getByText(/共 7 条/)).toBeInTheDocument());
    expect(eventListItems()[0]).toHaveTextContent('#11');

    act(() => {
      source.emitRepoEvent(makeEvent({ seq: 21, category: 'file', action: 'modify' }));
    });
    expect(await screen.findByTestId('new-events-hint')).toHaveTextContent('有 1 条新事件');
    expect(eventListItems()[0]).toHaveTextContent('#11');

    // 匹配当前筛选的 git 事件插入顶部，计数保持不变
    act(() => {
      source.emitRepoEvent(
        makeEvent({
          seq: 22,
          category: 'git',
          action: 'commit',
          filePath: undefined,
          source: 'local-git',
          detail: {
            action: 'commit',
            commitHash: 'c'.repeat(40),
            message: 'realtime commit',
            author: 'bot',
            branch: 'main',
            filesChanged: 1,
            insertions: 2,
            deletions: 0,
          },
        }),
      );
    });
    await waitFor(() => expect(eventListItems()[0]).toHaveTextContent('#22'));
    expect(screen.getByTestId('new-events-hint')).toHaveTextContent('有 1 条新事件');

    await user.click(screen.getByRole('button', { name: '查看最新' }));
    await waitFor(() => expect(screen.queryByTestId('new-events-hint')).not.toBeInTheDocument());
  });

  it('browses file tree and previews text/image/pdf/not-previewable/too-large files', async () => {
    const user = userEvent.setup();
    renderRepoDetail();
    expect(await screen.findByText('README.md')).toBeInTheDocument();
    expect(screen.queryByText('.git')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('dir-src'));
    await user.click(await screen.findByTestId('file-src/main.ts'));
    expect(await screen.findByTestId('file-preview-text')).toHaveTextContent('preview content');
    expect(screen.getByTestId('download-link')).toHaveAttribute(
      'href',
      `/api/repos/${REPO_ID_1}/file/download?path=src%2Fmain.ts`,
    );
    expect(screen.getByRole('region', { name: 'git 历史版本' })).toBeInTheDocument();

    await user.click(screen.getByTestId('dir-assets'));
    await user.click(await screen.findByTestId('file-assets/logo.png'));
    expect(await screen.findByTestId('file-preview-image')).toHaveAttribute(
      'src',
      `/api/repos/${REPO_ID_1}/file?path=assets%2Flogo.png`,
    );

    await user.click(screen.getByTestId('file-assets/spec.pdf'));
    expect(await screen.findByTestId('file-preview-pdf')).toBeInTheDocument();

    await user.click(screen.getByTestId('file-assets/icon.svg'));
    expect(await screen.findByTestId('download-only-notice')).toHaveTextContent(
      '该类型不可预览，仅可下载',
    );

    await user.click(screen.getByTestId('dir-data'));
    await user.click(await screen.findByTestId('file-data/big-dump.bin'));
    expect(await screen.findByTestId('download-only-notice')).toHaveTextContent('超过 50MB 仅可下载');
  });

  it('shows mapped error for archived repository file browser', async () => {
    const transport = createFakeTransport();
    transport.repos.find((repo) => repo.id === REPO_ID_1)!.archived = true;
    renderRepoDetail(transport);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'repo-watch' })).toBeInTheDocument());
    expect(await screen.findByText(/文件树加载失败：已取消监控/)).toBeInTheDocument();
  });

  it('keeps a single EventSource on error (no close/recreate) and closes on unmount', async () => {
    const { unmount } = render(
      (() => {
        const client = createClient(createFakeTransport());
        return (
          <MemoryRouter initialEntries={[`/repos/${REPO_ID_1}`]}>
            <Routes>
              <Route path="/repos/:id" element={<RepoDetail client={client} />} />
            </Routes>
          </MemoryRouter>
        );
      })(),
    );
    await screen.findByRole('heading', { name: 'repo-watch' });
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    act(() => {
      source.emitError();
    });
    expect(screen.getByTestId('stream-state')).toHaveTextContent('实时连接已断开，自动重连中…');
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(source.closeCalls).toBe(0);

    unmount();
    expect(source.closeCalls).toBe(1);
  });
});
