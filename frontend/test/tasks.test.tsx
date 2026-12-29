import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { AppRoutes } from '../src/App';
import { EventList } from '../src/components/EventList';
import { RepoDetail } from '../src/pages/RepoDetail';
import { Tasks } from '../src/pages/Tasks';
import type { Event, Task, TaskRun } from '../src/types';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_EVENTS, REPO_ID_1 } from './fixtures';

const TASK_ID_1 = '80000000-0000-4000-8000-000000000001';
const TASK_ID_2 = '80000000-0000-4000-8000-000000000002';
const RUN_ID_1 = '81000000-0000-4000-8000-000000000001';
const RUN_ID_2 = '81000000-0000-4000-8000-000000000002';
const HASH_A = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: TASK_ID_1,
    name: '每日 AI 资讯',
    repoId: REPO_ID_1,
    agent: 'pi',
    prompt: '搜索今天 AI 资讯写入 news/{{date}}.md',
    cron: '0 8 * * *',
    templateId: 'ai-news',
    enabled: true,
    createdAt: '2026-12-24T08:00:00.000Z',
    updatedAt: '2026-12-24T08:00:00.000Z',
    nextRunAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

function makeRun(overrides: Partial<TaskRun> = {}): TaskRun {
  return {
    id: RUN_ID_1,
    taskId: TASK_ID_1,
    trigger: 'schedule',
    status: 'success',
    startedAt: '2026-12-29T08:00:00.000Z',
    finishedAt: '2026-12-29T08:01:23.000Z',
    exitCode: 0,
    commitHash: HASH_A,
    error: null,
    logTail: 'created news/2026-12-29.md\nchore(task): done',
    ...overrides,
  };
}

const TASK_EVENT: Event = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000030',
  repoId: REPO_ID_1,
  seq: 30,
  timestamp: '2026-12-29T08:01:23.000Z',
  category: 'task',
  action: 'task_run',
  source: 'task-scheduler',
  detail: {
    action: 'task_run',
    taskId: TASK_ID_1,
    taskName: '每日 AI 资讯',
    runId: RUN_ID_1,
    status: 'success',
    commitHash: HASH_A,
    exitCode: 0,
  },
};

function renderTasks(transport = createFakeTransport()) {
  const client = createClient(transport);
  render(
    <MemoryRouter initialEntries={['/tasks']}>
      <Routes>
        <Route path="/tasks" element={<Tasks client={client} />} />
      </Routes>
    </MemoryRouter>,
  );
  return { client, transport };
}

describe('Tasks / Phase 10b 轨道 B', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('registers /tasks route and sidebar link with Clock icon (including collapsed state)', async () => {
    const transport = createFakeTransport();
    vi.stubGlobal('fetch', vi.fn(transport));
    render(
      <MemoryRouter initialEntries={['/tasks']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: '自动化任务' })).toBeInTheDocument();
    expect(screen.getByTestId('tasks-page')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: '主导航' });
    const link = screen.getByRole('link', { name: '自动化任务' });
    expect(link).toHaveAttribute('aria-current', 'page');
    expect(link.querySelector('svg.lucide-clock')).not.toBeNull();
    expect(within(nav).getByText('自动化任务')).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(within(nav).queryByText('自动化任务')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '自动化任务' })).toBeInTheDocument();
  });

  it('renders task cards with repo, agent, cron text, next run and last run status', async () => {
    const transport = createFakeTransport({
      tasks: [
        makeTask(),
        makeTask({
          id: TASK_ID_2,
          name: '夜间巡检',
          agent: 'codex',
          cron: '0 * * * *',
          enabled: false,
          nextRunAt: null,
        }),
      ],
      taskRuns: {
        [TASK_ID_1]: [makeRun()],
        [TASK_ID_2]: [makeRun({ id: RUN_ID_2, taskId: TASK_ID_2, status: 'failed', exitCode: 1 })],
      },
    });
    renderTasks(transport);

    const card1 = await screen.findByTestId(`task-card-${TASK_ID_1}`);
    expect(within(card1).getByText('每日 AI 资讯')).toBeInTheDocument();
    expect(within(card1).getByText('目标仓库：repo-watch')).toBeInTheDocument();
    expect(within(card1).getByText('智能体：pi')).toBeInTheDocument();
    expect(within(card1).getByText('周期：每天 8:00')).toBeInTheDocument();
    expect(within(card1).getByTestId(`task-next-run-${TASK_ID_1}`)).toHaveTextContent('2026-12-30 08:00:00');
    expect(within(card1).getByTestId(`task-last-run-${TASK_ID_1}`)).toHaveTextContent('上次运行状态：成功');

    const card2 = screen.getByTestId(`task-card-${TASK_ID_2}`);
    expect(within(card2).getByText('智能体：Codex')).toBeInTheDocument();
    expect(within(card2).getByText('周期：每小时整点')).toBeInTheDocument();
    expect(within(card2).getByTestId(`task-next-run-${TASK_ID_2}`)).toHaveTextContent('已禁用');
    expect(within(card2).getByTestId(`task-last-run-${TASK_ID_2}`)).toHaveTextContent('失败');
  });

  it('applies template, previews next 3 cron runs and submits a new task', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderTasks(transport);

    await user.click(await screen.findByRole('button', { name: '新建任务' }));
    expect(screen.getByTestId('task-form')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('智能体'), 'claude');
    await user.selectOptions(screen.getByLabelText('模板'), 'ai-news');

    expect(screen.getByLabelText('任务名称')).toHaveValue('');
    expect(screen.getByLabelText('智能体')).toHaveValue('pi');
    expect(screen.getByLabelText('Cron 表达式')).toHaveValue('0 8 * * *');
    expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toContain('AI 资讯编辑');

    const preview = await screen.findByTestId('cron-preview');
    expect(within(preview).getAllByRole('listitem')).toHaveLength(3);

    await user.type(screen.getByLabelText('任务名称'), '每日 AI 资讯');
    await user.click(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      const post = transport.calls.find(
        (call) => call.method === 'POST' && call.path === '/api/tasks',
      );
      expect(post).toBeDefined();
      expect(post?.body).toMatchObject({
        name: '每日 AI 资讯',
        repoId: REPO_ID_1,
        agent: 'pi',
        cron: '0 8 * * *',
        templateId: 'ai-news',
      });
    });
    expect(await screen.findByText('每日 AI 资讯')).toBeInTheDocument();
    expect(screen.queryByTestId('task-form')).not.toBeInTheDocument();
  });

  it('blocks invalid cron with an error and keeps submit disabled', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport();
    renderTasks(transport);

    await user.click(await screen.findByRole('button', { name: '新建任务' }));
    const cronInput = screen.getByLabelText('Cron 表达式');
    await user.clear(cronInput);
    await user.type(cronInput, '60 * * * *');

    expect(await screen.findByTestId('cron-error')).toHaveTextContent('输入格式有误');
    expect(screen.getByRole('button', { name: '创建任务' })).toBeDisabled();
    await user.type(screen.getByLabelText('任务名称'), '坏 cron');
    expect(
      transport.calls.some((call) => call.method === 'POST' && call.path === '/api/tasks'),
    ).toBe(false);
  });

  it('supports cron presets and legal no-solution cron preview', async () => {
    const user = userEvent.setup();
    renderTasks(createFakeTransport());

    await user.click(await screen.findByRole('button', { name: '新建任务' }));
    await user.click(screen.getByRole('button', { name: '工作日 9:00' }));
    expect(screen.getByLabelText('Cron 表达式')).toHaveValue('0 9 * * 1-5');
    await screen.findByTestId('cron-preview');

    const cronInput = screen.getByLabelText('Cron 表达式');
    await user.clear(cronInput);
    await user.type(cronInput, '0 0 31 2 *');
    expect(await screen.findByTestId('cron-no-match')).toBeInTheDocument();
    expect(screen.queryByTestId('cron-error')).not.toBeInTheDocument();
  });

  it('warns when an unavailable agent is selected and maps submit errors', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      taskCreateError: { status: 409, code: 'REPO_ALREADY_EXISTS', message: 'duplicate' },
    });
    renderTasks(transport);

    await user.click(await screen.findByRole('button', { name: '新建任务' }));
    await user.selectOptions(screen.getByLabelText('智能体'), 'claude');
    expect(screen.getByTestId('agent-not-installed')).toHaveTextContent('未安装');
    expect(screen.getByTestId('agent-not-installed')).toHaveTextContent('AGENT_NOT_FOUND');
    expect(screen.getByLabelText('智能体')).toHaveValue('claude');

    await user.selectOptions(screen.getByLabelText('智能体'), 'pi');
    expect(screen.queryByTestId('agent-not-installed')).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('任务名称'), '报错任务');
    await user.type(screen.getByLabelText('Prompt'), '执行巡检');
    await screen.findByTestId('cron-preview');
    await user.click(screen.getByRole('button', { name: '创建任务' }));
    await waitFor(() =>
      expect(
        transport.calls.some((call) => call.method === 'POST' && call.path === '/api/tasks'),
      ).toBe(true),
    );
    expect(await screen.findByTestId('task-form-error')).toHaveTextContent('已监控');
  });

  it('toggles enabled via PATCH enabled', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ tasks: [makeTask()] });
    renderTasks(transport);

    const toggle = await screen.findByTestId(`task-toggle-${TASK_ID_1}`);
    expect(toggle).toBeChecked();
    await user.click(toggle);

    await waitFor(() => {
      const patch = transport.calls.find(
        (call) => call.method === 'PATCH' && call.path === `/api/tasks/${TASK_ID_1}`,
      );
      expect(patch?.body).toEqual({ enabled: false });
    });
    expect(screen.getByTestId(`task-next-run-${TASK_ID_1}`)).toHaveTextContent('已禁用');
    expect(within(screen.getByTestId(`task-card-${TASK_ID_1}`)).getByText('已禁用')).toBeInTheDocument();
  });

  it('triggers immediate run and disables button while a run is running', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ tasks: [makeTask()] });
    renderTasks(transport);

    const runButton = await screen.findByTestId(`task-run-${TASK_ID_1}`);
    await user.click(runButton);

    await waitFor(() =>
      expect(
        transport.calls.some(
          (call) => call.method === 'POST' && call.path === `/api/tasks/${TASK_ID_1}/run`,
        ),
      ).toBe(true),
    );
    expect(await screen.findByTestId('task-runs-panel')).toBeInTheDocument();
    expect(screen.getByTestId('task-runs-panel')).toHaveTextContent('运行中');
    expect(screen.getByTestId(`task-run-${TASK_ID_1}`)).toBeDisabled();

    // 409 TASK_RUNNING 场景：已有 running run 时禁用按钮
    const busyTransport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: {
        [TASK_ID_1]: [makeRun({ status: 'running', finishedAt: null, exitCode: null, commitHash: null })],
      },
    });
    renderTasks(busyTransport);
    expect(await screen.findByTestId(`task-run-${TASK_ID_1}`)).toBeDisabled();
    expect(
      busyTransport.calls.some(
        (call) => call.method === 'POST' && call.path === `/api/tasks/${TASK_ID_1}/run`,
      ),
    ).toBe(false);
  });

  it('shows run details, error and collapsible logTail', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      taskRuns: {
        [TASK_ID_1]: [
          makeRun(),
          makeRun({
            id: RUN_ID_2,
            status: 'failed',
            trigger: 'manual',
            exitCode: 1,
            commitHash: null,
            error: 'EXIT_CODE_1',
            logTail: 'boom: network error',
          }),
        ],
      },
    });
    renderTasks(transport);

    await user.click(await screen.findByTestId(`task-runs-${TASK_ID_1}`));
    const panel = await screen.findByTestId('task-runs-panel');
    expect(within(panel).getByText('成功')).toBeInTheDocument();
    expect(within(panel).getByText('触发：定时')).toBeInTheDocument();
    expect(within(panel).getByText('退出码：0')).toBeInTheDocument();
    expect(within(panel).getByText('提交：a1b2c3d…')).toBeInTheDocument();
    expect(within(panel).getByText('触发：手动')).toBeInTheDocument();
    expect(within(panel).getByText('EXIT_CODE_1')).toBeInTheDocument();

    const summaries = within(panel).getAllByText('查看日志');
    await user.click(summaries[0]);
    expect(screen.getByTestId(`run-log-${RUN_ID_1}`)).toHaveTextContent('created news/2026-12-29.md');
  });

  it('deletes a task via DELETE and removes it from the list', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ tasks: [makeTask()] });
    renderTasks(transport);

    await user.click(await screen.findByTestId(`task-delete-${TASK_ID_1}`));
    await waitFor(() =>
      expect(
        transport.calls.some(
          (call) => call.method === 'DELETE' && call.path === `/api/tasks/${TASK_ID_1}`,
        ),
      ).toBe(true),
    );
    expect(screen.queryByTestId(`task-card-${TASK_ID_1}`)).not.toBeInTheDocument();
  });

  it('opens edit form and submits PATCH with updated fields', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({ tasks: [makeTask()] });
    renderTasks(transport);

    await user.click(await screen.findByTestId(`task-edit-${TASK_ID_1}`));
    expect(screen.getByLabelText('任务名称')).toHaveValue('每日 AI 资讯');
    expect(screen.getByLabelText('目标仓库')).toBeDisabled();
    await screen.findByTestId('cron-preview');
    await user.clear(screen.getByLabelText('任务名称'));
    await user.type(screen.getByLabelText('任务名称'), 'AI 资讯 v2');
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      const patch = transport.calls.find(
        (call) => call.method === 'PATCH' && call.path === `/api/tasks/${TASK_ID_1}`,
      );
      expect(patch?.body).toMatchObject({ name: 'AI 资讯 v2' });
    });
    expect(screen.queryByTestId('task-form')).not.toBeInTheDocument();
  });

  it('renders task_run event label, tone, icon and detail', () => {
    render(<EventList events={[TASK_EVENT]} />);
    const item = screen.getByTestId(`event-${TASK_EVENT.id}`);
    expect(item).toHaveAttribute('data-tone', 'task');
    expect(item.querySelector('svg.lucide-clock')).not.toBeNull();
    expect(within(item).getByText('任务')).toBeInTheDocument();
    expect(within(item).getByText('任务执行')).toBeInTheDocument();
    const detail = within(item).getByTestId('task-run-detail');
    expect(detail).toHaveTextContent('任务：每日 AI 资讯');
    expect(detail).toHaveTextContent('状态：成功');
    expect(detail).toHaveTextContent('退出码：0');
    expect(detail).toHaveTextContent('a1b2c3d…');
  });

  it('filters RepoDetail events by task category', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      events: [...FIXTURE_EVENTS, TASK_EVENT],
    });
    const client = createClient(transport);
    render(
      <MemoryRouter initialEntries={[`/repos/${REPO_ID_1}`]}>
        <Routes>
          <Route path="/repos/:id" element={<RepoDetail client={client} />} />
        </Routes>
      </MemoryRouter>,
    );

    await user.selectOptions(await screen.findByLabelText('分类'), 'task');
    await waitFor(() =>
      expect(
        transport.calls.some((call) =>
          call.path.startsWith(`/api/repos/${REPO_ID_1}/events?`) &&
          call.path.includes('category=task'),
        ),
      ).toBe(true),
    );
    expect(await screen.findByTestId(`event-${TASK_EVENT.id}`)).toHaveTextContent('任务：每日 AI 资讯');
  });
});
