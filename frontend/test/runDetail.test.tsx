import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient, type Transport } from '../src/api/client';
import { RunDetail } from '../src/pages/RunDetail';
import { Tasks } from '../src/pages/Tasks';
import { ToastProvider } from '../src/toast/ToastContext';
import type { Task, TaskRun } from '../src/types';
import { REPO_ID_1 } from './fixtures';
import { createFakeTransport, type FakeTransport } from './fakeTransport';

const TASK_ID = '80000000-0000-4000-8000-000000000001';
const RUN_ID = '81000000-0000-4000-8000-000000000001';
const HASH_A = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: TASK_ID,
    name: '每日 AI 资讯',
    repoId: REPO_ID_1,
    agent: 'pi',
    prompt: '搜索今天 AI 资讯写入 news/{{date}}.md',
    cron: '0 8 * * *',
    templateId: null,
    enabled: true,
    archived: false,
    createdAt: '2026-12-24T08:00:00.000Z',
    updatedAt: '2026-12-24T08:00:00.000Z',
    nextRunAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

function makeRun(overrides: Partial<TaskRun> = {}): TaskRun {
  return {
    id: RUN_ID,
    taskId: TASK_ID,
    trigger: 'schedule',
    status: 'success',
    startedAt: '2026-12-29T08:00:00.000Z',
    finishedAt: '2026-12-29T08:01:05.000Z',
    exitCode: 0,
    commitHash: HASH_A,
    error: null,
    logTail: 'created news/2026-12-29.md\nchore(task): done',
    ...overrides,
  };
}

function renderRunDetail(
  transport: FakeTransport | Transport,
  { withToast = false }: { withToast?: boolean } = {},
) {
  const client = createClient(transport);
  const element = (
    <MemoryRouter initialEntries={[`/automation/console/runs/${TASK_ID}/${RUN_ID}`]}>
      <Routes>
        <Route path="/automation/console/runs/:taskId/:runId" element={<RunDetail client={client} />} />
      </Routes>
    </MemoryRouter>
  );
  render(withToast ? <ToastProvider>{element}</ToastProvider> : element);
  return { client, transport };
}

/** 包装 fake transport：命中 run 详情 GET 的前 failCount 次返回 404。 */
function createFlakyDetailTransport(failCount: number): FakeTransport {
  const inner = createFakeTransport({ tasks: [makeTask()], taskRuns: { [TASK_ID]: [makeRun()] } });
  let failures = failCount;
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (failures > 0 && raw.includes(`/runs/${RUN_ID}`) && !raw.includes('cancel')) {
      failures -= 1;
      return new Response(
        JSON.stringify({ error: { code: 'RUN_NOT_FOUND', message: 'Run not found' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return inner(input, init);
  }) as FakeTransport;
  wrapped.calls = inner.calls;
  return wrapped;
}

/** 包装 fake transport：POST cancel 一律失败。 */
function createCancelFailingTransport(): FakeTransport {
  const inner = createFakeTransport({
    tasks: [makeTask()],
    taskRuns: { [TASK_ID]: [makeRun({ status: 'running', finishedAt: null })] },
  });
  const wrapped = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (raw.includes('/cancel')) {
      return new Response(
        JSON.stringify({ error: { code: 'RUN_NOT_RUNNING', message: 'Run is not running' } }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return inner(input, init);
  }) as FakeTransport;
  wrapped.calls = inner.calls;
  return wrapped;
}

describe('RunDetail / Phase 13 运行详情页', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders loading then detail meta, duration, log and back link', async () => {
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun()] },
      taskRunLogs: { [RUN_ID]: { log: 'line 1\nline 2\nfull log body', logTruncated: true } },
    });
    renderRunDetail(transport);

    expect(screen.getByText('加载中…')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '返回总控制台' })).toBeInTheDocument();

    await screen.findByTestId('run-detail-task-name');
    expect(screen.getByTestId('run-detail-task-name')).toHaveTextContent('每日 AI 资讯');
    expect(screen.getByTestId('run-detail-status')).toHaveTextContent('成功');
    expect(screen.getByTestId('run-detail-status')).toHaveAttribute('data-status', 'success');
    const meta = screen.getByTestId('run-detail-meta');
    expect(meta).toHaveTextContent('触发：定时');
    expect(meta).toHaveTextContent('开始：2026-12-29 08:00:00');
    expect(meta).toHaveTextContent('结束：2026-12-29 08:01:05');
    expect(meta).toHaveTextContent('耗时：1 分 5 秒');
    expect(meta).toHaveTextContent('退出码：0');
    expect(meta).toHaveTextContent('提交：a1b2c3d…');
    expect(meta).toContainHTML(TASK_ID);
    expect(meta).toContainHTML(RUN_ID);
    expect(screen.queryByTestId('run-detail-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('run-detail-truncated')).toHaveTextContent(
      '日志较长，仅显示末尾 200,000 字符',
    );
    expect(screen.getByTestId('run-detail-log')).toHaveTextContent('full log body');
    expect(screen.queryByTestId('run-detail-cancel')).not.toBeInTheDocument();
  });

  it('shows （无日志） and disables copy for empty log', async () => {
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun({ logTail: '' })] },
    });
    renderRunDetail(transport);

    await screen.findByTestId('run-detail-task-name');
    expect(screen.getByTestId('run-detail-log')).toHaveTextContent('（无日志）');
    expect(screen.getByTestId('run-detail-copy')).toBeDisabled();
    expect(screen.queryByTestId('run-detail-truncated')).not.toBeInTheDocument();
  });

  it('shows load error with retry, then recovers on retry', async () => {
    const user = userEvent.setup();
    const transport = createFlakyDetailTransport(1);
    renderRunDetail(transport);

    const alert = await screen.findByTestId('run-detail-load-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Run not found');
    expect(screen.getByTestId('run-detail-retry')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '返回总控制台' })).toBeInTheDocument();

    await user.click(screen.getByTestId('run-detail-retry'));
    await screen.findByTestId('run-detail-task-name');
    expect(screen.getByTestId('run-detail-log')).toHaveTextContent('chore(task): done');
    expect(screen.queryByTestId('run-detail-load-error')).not.toBeInTheDocument();
  });

  it('copies log to clipboard and shows 已复制; failure shows error', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun()] },
    });
    renderRunDetail(transport);
    await screen.findByTestId('run-detail-task-name');

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    await user.click(screen.getByTestId('run-detail-copy'));
    expect(writeText).toHaveBeenCalledWith('created news/2026-12-29.md\nchore(task): done');
    expect(screen.getByTestId('run-detail-copy')).toHaveTextContent('已复制');
    expect(screen.queryByTestId('run-detail-copy-error')).not.toBeInTheDocument();

    const failTransport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun()] },
    });
    const secondView = renderRunDetail(failTransport);
    const secondCopy = await screen.findAllByTestId('run-detail-copy');
    void secondView;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
    });
    await user.click(secondCopy[secondCopy.length - 1]);
    await waitFor(() => {
      const errors = screen.getAllByTestId('run-detail-copy-error');
      expect(errors[errors.length - 1]).toHaveTextContent('复制失败，请手动复制');
    });
  });

  it('refresh button re-fetches the run detail', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun({ status: 'running', finishedAt: null })] },
    });
    renderRunDetail(transport);
    await screen.findByTestId('run-detail-status');
    expect(screen.getByTestId('run-detail-status')).toHaveTextContent('运行中');

    // 点刷新应再次请求详情
    const detailCalls = () =>
      transport.calls.filter((call) => call.path.includes(`/runs/${RUN_ID}`) && call.method === 'GET');
    await user.click(screen.getByTestId('run-detail-refresh'));
    await waitFor(() => expect(detailCalls().length).toBeGreaterThanOrEqual(2));
  });

  it('cancels a running run: POST cancel, refetch shows failed, toast appears', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun({ status: 'running', finishedAt: null })] },
    });
    renderRunDetail(transport, { withToast: true });
    await screen.findByTestId('run-detail-status');
    expect(screen.getByTestId('run-detail-status')).toHaveTextContent('运行中');

    await user.click(screen.getByTestId('run-detail-cancel'));
    await waitFor(() => {
      expect(screen.getByTestId('run-detail-status')).toHaveTextContent('失败');
    });
    expect(screen.getByTestId('run-detail-error')).toHaveTextContent('CANCELLED_BY_USER');
    expect(screen.queryByTestId('run-detail-cancel')).not.toBeInTheDocument();
    expect(screen.getByText('已取消运行')).toBeInTheDocument();
    const cancelCall = transport.calls.find((call) => call.method === 'POST' && call.path.includes('/cancel'));
    expect(cancelCall).toBeDefined();
    expect(cancelCall!.path).toBe(`/api/tasks/${TASK_ID}/runs/${RUN_ID}/cancel`);
  });

  it('shows action error when cancel fails and keeps the button usable', async () => {
    const user = userEvent.setup();
    const transport = createCancelFailingTransport();
    renderRunDetail(transport);
    await screen.findByTestId('run-detail-status');

    await user.click(screen.getByTestId('run-detail-cancel'));
    const actionError = await screen.findByTestId('run-detail-action-error');
    expect(actionError).toHaveAttribute('role', 'alert');
    expect(actionError).toHaveTextContent('Run is not running');
    expect(screen.getByTestId('run-detail-cancel')).toBeEnabled();
  });

  it('Tasks run list renders 查看详情 link with correct href', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: { [TASK_ID]: [makeRun()] },
    });
    const client = createClient(transport);
    render(
      <MemoryRouter initialEntries={['/automation/console']}>
        <Routes>
          <Route path="/automation/console" element={<Tasks client={client} />} />
        </Routes>
      </MemoryRouter>,
    );
    // 运行记录面板按需展开：先点「运行记录」按钮
    await user.click(await screen.findByTestId(`task-runs-${TASK_ID}`));
    const link = await screen.findByTestId(`run-detail-link-${RUN_ID}`);
    expect(link).toHaveTextContent('查看详情');
    expect(link).toHaveAttribute('href', `/automation/console/runs/${TASK_ID}/${RUN_ID}`);
    // 既有「查看日志」details 保留
    expect(screen.getByText('查看日志')).toBeInTheDocument();
    expect(screen.getByTestId(`run-${RUN_ID}`)).toBeInTheDocument();
    expect(screen.getByTestId(`run-log-${RUN_ID}`)).toBeInTheDocument();
    expect(screen.queryByTestId('run-detail-action-error')).not.toBeInTheDocument();
  });
});
