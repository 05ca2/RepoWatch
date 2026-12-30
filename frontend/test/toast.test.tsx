import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { Agents } from '../src/pages/Agents';
import { Tasks } from '../src/pages/Tasks';
import { ToastProvider, useToast } from '../src/toast/ToastContext';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';

function Trigger() {
  const { showToast } = useToast();
  return (
    <div>
      <button type="button" onClick={() => showToast('普通提示')}>
        显示 info
      </button>
      <button type="button" onClick={() => showToast('操作成功', 'success')}>
        显示 success
      </button>
      {[1, 2, 3, 4].map((index) => (
        <button key={index} type="button" onClick={() => showToast(`第 ${index} 条`)}>
          {`推送 ${index}`}
        </button>
      ))}
    </div>
  );
}

function NoProviderProbe() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast('安全 no-op')}>
      无 Provider
    </button>
  );
}

describe('Toast / Phase 12', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders variants, close button and auto-dismisses after 4000ms', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    expect(screen.getByTestId('toast-host')).toHaveAttribute('aria-live', 'polite');

    fireEvent.click(screen.getByRole('button', { name: '显示 info' }));
    fireEvent.click(screen.getByRole('button', { name: '显示 success' }));
    const toasts = screen.getAllByRole('status');
    expect(toasts).toHaveLength(2);
    expect(toasts[0]).toHaveAttribute('data-variant', 'info');
    expect(toasts[1]).toHaveAttribute('data-variant', 'success');
    expect(within(toasts[1]).getByRole('button', { name: '关闭通知' })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(3999));
    expect(screen.getAllByRole('status')).toHaveLength(2);
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryAllByRole('status')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '显示 success' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭通知' }));
    expect(screen.queryAllByRole('status')).toHaveLength(0);
  });

  it('keeps at most 3 toasts', () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    for (const index of [1, 2, 3, 4]) {
      fireEvent.click(screen.getByRole('button', { name: `推送 ${index}` }));
    }
    const toasts = screen.getAllByRole('status');
    expect(toasts).toHaveLength(3);
    expect(toasts[0]).toHaveTextContent('第 2 条');
    expect(toasts[2]).toHaveTextContent('第 4 条');
  });

  it('is a safe no-op without ToastProvider', () => {
    render(<NoProviderProbe />);
    fireEvent.click(screen.getByRole('button', { name: '无 Provider' }));
    expect(screen.queryByTestId('toast-host')).not.toBeInTheDocument();
  });

  it('shows success toast when running a task and refreshing agent detection', async () => {
    const user = userEvent.setup();
    const taskId = '80000000-0000-4000-8000-000000000001';
    const transport = createFakeTransport({
      tasks: [
        {
          id: taskId,
          name: '每日 AI 资讯',
          repoId: REPO_ID_1,
          agent: 'pi',
          prompt: '写资讯',
          cron: '0 8 * * *',
          templateId: null,
          enabled: true,
          archived: false,
          createdAt: '2026-12-24T08:00:00.000Z',
          updatedAt: '2026-12-24T08:00:00.000Z',
          nextRunAt: null,
        },
      ],
    });
    const client = createClient(transport);
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/automation/console']}>
          <Routes>
            <Route path="/automation/console" element={<Tasks client={client} />} />
            <Route path="/automation/agents" element={<Agents client={client} />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );

    await user.click(await screen.findByTestId(`task-run-${taskId}`));
    expect(await screen.findByText('已开始运行任务：每日 AI 资讯')).toBeInTheDocument();
    expect(screen.getByText('已开始运行任务：每日 AI 资讯').closest('[role="status"]')).toHaveAttribute(
      'data-variant',
      'success',
    );

    // Agents 刷新成功 toast（使用独立渲染避免同一路由切换的复杂性）
    const agentsTransport = createFakeTransport();
    const agentsClient = createClient(agentsTransport);
    const second = render(
      <ToastProvider>
        <Agents client={agentsClient} />
      </ToastProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('agents-summary')).toHaveTextContent('8 / 15'));
    await user.click(screen.getByRole('button', { name: '刷新检测' }));
    expect(await screen.findByText('智能体检测已刷新')).toBeInTheDocument();
    second.unmount();
  });
});
