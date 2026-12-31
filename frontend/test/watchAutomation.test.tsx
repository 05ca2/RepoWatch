import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { LanguageProvider } from '../src/i18n/LanguageContext';
import { Tasks } from '../src/pages/Tasks';
import type { Task, TaskRun } from '../src/types';
import { REPO_ID_1 } from './fixtures';
import { createFakeTransport, type FakeTransport } from './fakeTransport';

const SCHEDULE_ID = '80000000-0000-4000-8000-000000000001';
const WATCH_ID = '80000000-0000-4000-8000-000000000002';
const WATCH_RUN_ID = '81000000-0000-4000-8000-000000000002';

const SCHEDULE_TASK: Task = {
  id: SCHEDULE_ID,
  name: '每日 AI 资讯',
  repoId: REPO_ID_1,
  agent: 'pi',
  prompt: 'Collect AI news',
  cron: '0 8 * * *',
  templateId: null,
  type: 'schedule',
  enabled: true,
  archived: false,
  createdAt: '2026-12-24T08:00:00.000Z',
  updatedAt: '2026-12-24T08:00:00.000Z',
  nextRunAt: '2026-12-30T08:00:00.000Z',
};

const WATCH_TASK: Task = {
  id: WATCH_ID,
  name: '会议转写整理',
  repoId: REPO_ID_1,
  agent: 'pi',
  prompt: 'Summarize {{file}} into meeting minutes',
  cron: '',
  templateId: null,
  type: 'watch',
  watchPattern: 'meetings/**/*.md',
  watchActions: ['add', 'modify'],
  enabled: true,
  archived: false,
  createdAt: '2026-12-24T08:00:00.000Z',
  updatedAt: '2026-12-24T08:00:00.000Z',
  nextRunAt: null,
};

const WATCH_RUN: TaskRun = {
  id: WATCH_RUN_ID,
  taskId: WATCH_ID,
  trigger: 'watch',
  status: 'success',
  startedAt: '2026-12-29T08:00:00.000Z',
  finishedAt: '2026-12-29T08:00:05.000Z',
  exitCode: 0,
  commitHash: null,
  error: null,
  logTail: 'minutes created',
};

function makeTransport(tasks: Task[] = [SCHEDULE_TASK, WATCH_TASK]): FakeTransport {
  return createFakeTransport({
    tasks,
    taskRuns: { [WATCH_ID]: [WATCH_RUN] },
  });
}

function renderTasks(transport = makeTransport()) {
  const client = createClient(transport);
  render(
    <LanguageProvider>
      <MemoryRouter initialEntries={['/automation/console']}>
        <Tasks client={client} />
      </MemoryRouter>
    </LanguageProvider>,
  );
  return { client, transport };
}

describe('Realtime Watch Automation / Phase 16 Tasks', () => {
  it('separates scheduled and watch tasks with tabs, counts and filters', async () => {
    const user = userEvent.setup();
    renderTasks();

    expect(screen.getByTestId('task-kind-schedule')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('task-kind-watch')).toHaveAttribute('aria-pressed', 'false');
    expect(await screen.findByTestId(`task-card-${SCHEDULE_ID}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`task-card-${WATCH_ID}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('console-stat-active')).toHaveTextContent('1');
    expect(screen.getByTestId('task-filter-all')).toHaveTextContent('全部（1）');

    await user.click(screen.getByTestId('task-kind-watch'));
    expect(screen.getByTestId('task-kind-watch')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId(`task-card-${SCHEDULE_ID}`)).not.toBeInTheDocument();
    const watchCard = screen.getByTestId(`task-card-${WATCH_ID}`);
    expect(watchCard).toHaveTextContent('匹配：meetings/**/*.md');
    expect(watchCard).toHaveTextContent('触发动作：新增 / 修改');
    expect(watchCard).toHaveTextContent('实时监测自动化');
    expect(within(watchCard).getByTestId(`task-next-run-${WATCH_ID}`)).toHaveTextContent('实时监测');
    expect(screen.getByTestId('task-filter-all')).toHaveTextContent('全部（1）');
    expect(within(watchCard).getByTestId(`task-edit-${WATCH_ID}`)).toBeInTheDocument();
  });

  it('creates a watch task with pattern/actions/prompt and validates empty pattern', async () => {
    const user = userEvent.setup();
    const { transport } = renderTasks();

    await user.click(screen.getByTestId('task-kind-watch'));
    await user.click(screen.getByRole('button', { name: '新建任务' }));
    const typeSelect = screen.getByLabelText('任务类型');
    expect(typeSelect).toHaveValue('watch');
    expect(screen.queryByLabelText('Cron 表达式')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('模板')).not.toBeInTheDocument();

    expect(screen.getByTestId('watch-pattern-error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '创建任务' })).toBeDisabled();
    expect(screen.getByTestId('watch-action-add')).toBeChecked();
    expect(screen.getByTestId('watch-action-modify')).toBeChecked();
    expect(screen.getByTestId('watch-action-rename')).not.toBeChecked();

    await user.type(screen.getByLabelText('任务名称'), '会议转写整理新任务');
    await user.type(screen.getByTestId('watch-pattern-input'), 'meetings/**/*.md');
    fireEvent.change(screen.getByTestId('watch-prompt-input'), { target: { value: 'Summarize {{file}}' } });
    expect(screen.getByRole('button', { name: '创建任务' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '创建任务' }));

    await waitFor(() => {
      expect(
        transport.calls.some((call) => call.method === 'POST' && call.path === '/api/tasks'),
      ).toBe(true);
    });
    const post = transport.calls.find((call) => call.method === 'POST' && call.path === '/api/tasks');
    expect(post!.body).toMatchObject({
      type: 'watch',
      name: '会议转写整理新任务',
      watchPattern: 'meetings/**/*.md',
      watchActions: ['add', 'modify'],
      prompt: 'Summarize {{file}}',
    });
    expect(post!.body.cron).toBeUndefined();
    await waitFor(() => {
      expect(screen.getByTestId('task-filter-all')).toHaveTextContent('全部（2）');
    });
  });

  it('edits a watch task with prefilled pattern/actions and disabled repo', async () => {
    const user = userEvent.setup();
    const transport = makeTransport();
    render(
      <LanguageProvider>
        <MemoryRouter initialEntries={['/automation/console']}>
          <Tasks client={createClient(transport)} />
        </MemoryRouter>
      </LanguageProvider>
    );

    await user.click(await screen.findByTestId('task-kind-watch'));
    await user.click(screen.getByTestId(`task-edit-${WATCH_ID}`));
    expect(screen.getByTestId('watch-pattern-input')).toHaveValue('meetings/**/*.md');
    expect(screen.getByTestId('watch-action-add')).toBeChecked();
    expect(screen.getByTestId('watch-action-modify')).toBeChecked();
    expect(screen.getByLabelText('目标仓库')).toBeDisabled();

    await user.clear(screen.getByTestId('watch-pattern-input'));
    await user.type(screen.getByTestId('watch-pattern-input'), 'notes/*.md');
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(
        transport.calls.some(
          (call) => call.method === 'PATCH' && call.path === `/api/tasks/${WATCH_ID}`,
        ),
      ).toBe(true);
    });
    const patch = transport.calls.find(
      (call) => call.method === 'PATCH' && call.path === `/api/tasks/${WATCH_ID}`,
    );
    expect(patch!.body).toMatchObject({
      name: '会议转写整理',
      watchPattern: 'notes/*.md',
      watchActions: ['add', 'modify'],
    });
    expect(patch!.body.cron).toBeUndefined();
  });

  it('shows watch trigger label in run history', async () => {
    const user = userEvent.setup();
    renderTasks();
    await user.click(await screen.findByTestId('task-kind-watch'));
    await user.click(screen.getByTestId(`task-runs-${WATCH_ID}`));
    const run = await screen.findByTestId(`run-${WATCH_RUN_ID}`);
    expect(run).toHaveTextContent('触发：实时监测');
    expect(screen.getByTestId(`run-detail-link-${WATCH_RUN_ID}`)).toHaveAttribute(
      'href',
      `/automation/console/runs/${WATCH_ID}/${WATCH_RUN_ID}`,
    );
  });
});
