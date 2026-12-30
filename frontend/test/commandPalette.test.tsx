import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { createClient } from '../src/api/client';
import { CommandPalette } from '../src/components/CommandPalette';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import type { Event, Task } from '../src/types';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderPalette(transport = createFakeTransport()) {
  const client = createClient(transport);
  const view = render(
    <SettingsProvider>
      <ThemeProvider>
        <MemoryRouter initialEntries={['/']}>
          <CommandPalette client={client} />
          <LocationProbe />
        </MemoryRouter>
      </ThemeProvider>
    </SettingsProvider>,
  );
  return { client, transport, view };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: '80000000-0000-4000-8000-000000000001',
    name: 'repo-watch 每日巡检',
    repoId: REPO_ID_1,
    agent: 'pi',
    prompt: '检查 repo-watch 状态',
    cron: '0 8 * * *',
    templateId: null,
    enabled: true,
    archived: false,
    createdAt: '2026-12-24T08:00:00.000Z',
    updatedAt: '2026-12-24T08:00:00.000Z',
    nextRunAt: null,
    ...overrides,
  };
}

const SEARCH_EVENT: Event = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000040',
  repoId: REPO_ID_1,
  seq: 40,
  timestamp: '2026-12-29T08:00:00.000Z',
  category: 'file',
  action: 'modify',
  filePath: 'repo-watch-notes.md',
  source: 'local-fs',
  detail: { action: 'modify', sizeBytes: 120, isBinary: false },
};

describe('CommandPalette / Phase 12', () => {
  it('opens via button and ⌘K/Ctrl+K, closes on Esc and restores trigger focus', async () => {
    const user = userEvent.setup();
    renderPalette();
    const trigger = screen.getByRole('button', { name: '打开命令面板' });
    expect(trigger.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('⌘K')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    const dialog = screen.getByRole('dialog', { name: '命令面板' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByLabelText('搜索仓库、任务或事件')).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    expect(screen.getByRole('dialog', { name: '命令面板' })).toBeInTheDocument();
  });

  it('shows only navigation commands and actions for empty query without requesting /api/search', () => {
    const { transport } = renderPalette();
    fireEvent.click(screen.getByRole('button', { name: '打开命令面板' }));
    const dialog = screen.getByRole('dialog', { name: '命令面板' });
    for (const label of [
      '概览', '仓库目录', '仓库管理', '总控制台', '智能体面板', '设置', '用户手册',
      '切换主题', '折叠侧边栏',
    ]) {
      expect(within(dialog).getByText(label)).toBeInTheDocument();
    }
    expect(transport.calls.some((call) => call.path.startsWith('/api/search'))).toBe(false);
  });

  it('debounces search and groups repos, tasks and events with keyboard navigation', async () => {
    const user = userEvent.setup();
    const transport = createFakeTransport({
      tasks: [makeTask()],
      events: [SEARCH_EVENT],
    });
    renderPalette(transport);
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    const input = screen.getByLabelText('搜索仓库、任务或事件');
    await user.type(input, 'repo-watch');

    expect(
      transport.calls.some((call) => call.path.startsWith('/api/search')),
    ).toBe(false);
    await waitFor(() =>
      expect(
        transport.calls.some((call) => call.path.startsWith('/api/search?q=repo-watch')),
      ).toBe(true),
    );
    const dialog = screen.getByRole('dialog', { name: '命令面板' });
    expect(within(dialog).getByText('仓库')).toBeInTheDocument();
    expect(within(dialog).getByText('任务')).toBeInTheDocument();
    expect(within(dialog).getByText('事件')).toBeInTheDocument();
    expect(within(dialog).getByText('repo-watch-notes.md · 2026-12-29 08:00:00')).toBeInTheDocument();

    // 空查询时首个选项为「概览」；输入后导航过滤为空，首个选项为仓库 repo-watch
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('location')).toHaveTextContent(`/repos/${REPO_ID_1}`);
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument();

    // 重新打开时查询已清空（仅显示导航命令）
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    expect(screen.getByLabelText('搜索仓库、任务或事件')).toHaveValue('');
    expect(within(screen.getByRole('dialog', { name: '命令面板' })).getByText('概览')).toBeInTheDocument();
  });

  it('supports ArrowDown/ArrowUp cycling and theme toggle action', async () => {
    const user = userEvent.setup();
    renderPalette();
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    const options = screen.getAllByRole('button', { name: /./ }).filter((el) =>
      el.hasAttribute('aria-selected'),
    );
    expect(options.length).toBeGreaterThan(2);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    fireEvent.keyDown(screen.getByLabelText('搜索仓库、任务或事件'), { key: 'ArrowDown' });
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByLabelText('搜索仓库、任务或事件'), { key: 'ArrowUp' });
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('button', { name: /切换主题/ }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByTestId('location')).toHaveTextContent('/');
  });

  it('shows empty state and error alert', async () => {
    const user = userEvent.setup();
    const first = renderPalette(createFakeTransport());
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    await user.type(screen.getByLabelText('搜索仓库、任务或事件'), '完全不存在的关键词');
    expect(await screen.findByText('无匹配结果')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    first.view.unmount();

    const errorTransport = createFakeTransport({
      searchError: { status: 500, code: 'INTERNAL_ERROR', message: 'boom' },
    });
    renderPalette(errorTransport);
    await user.click(screen.getByRole('button', { name: '打开命令面板' }));
    await user.type(screen.getByLabelText('搜索仓库、任务或事件'), 'repo');
    expect(await screen.findByRole('alert')).toHaveTextContent('服务内部错误');
  });
});
