import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FakeEventSource } from './fakeEventSource';
import {
  NotificationBell,
} from '../src/components/NotificationBell';
import {
  NotificationProvider,
  NOTIFICATIONS_STORAGE_KEY,
  NOTIFICATION_SETTINGS_STORAGE_KEY,
  useNotification,
} from '../src/notifications/NotificationContext';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import type { Event } from '../src/types';
import { REPO_ID_1 } from './fixtures';

const CLOUD_EVENT: Event = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000050',
  repoId: REPO_ID_1,
  seq: 50,
  timestamp: '2026-12-29T09:00:00.000Z',
  category: 'cloud',
  action: 'pr_open',
  source: 'github',
  detail: {
    action: 'pr_open',
    number: 12,
    title: 'Add widget exporter',
    author: 'bob',
    url: 'https://github.com/acme/widgets/pull/12',
  },
};

function taskEvent(
  id: string,
  status: 'success' | 'failed' | 'timeout' | 'skipped',
  exitCode: number | null,
): Event {
  return {
    id,
    repoId: REPO_ID_1,
    seq: 51,
    timestamp: '2026-12-29T09:05:00.000Z',
    category: 'task',
    action: 'task_run',
    source: 'task-scheduler',
    detail: {
      action: 'task_run',
      taskId: '80000000-0000-4000-8000-000000000001',
      taskName: '每日 AI 资讯',
      runId: '81000000-0000-4000-8000-000000000001',
      status,
      commitHash: null,
      exitCode,
    },
  };
}

function PrefControls() {
  const { updatePreferences, preferences } = useNotification();
  return (
    <div>
      <span data-testid="pref-cloud">{String(preferences.notifyCloud)}</span>
      <span data-testid="pref-browser">{String(preferences.browserNotifications)}</span>
      <button type="button" onClick={() => updatePreferences({ notifyCloud: false })}>
        关闭云端通知
      </button>
      <button type="button" onClick={() => updatePreferences({ browserNotifications: true })}>
        开启桌面通知
      </button>
    </div>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function renderNotifications() {
  const view = render(
    <SettingsProvider>
      <ThemeProvider>
        <NotificationProvider>
          <MemoryRouter initialEntries={['/']}>
            <NotificationBell />
            <LocationProbe />
            <PrefControls />
            <div data-testid="outside">外部区域</div>
          </MemoryRouter>
        </NotificationProvider>
      </ThemeProvider>
    </SettingsProvider>,
  );
  return { view, sse: FakeEventSource.instances[0] };
}

describe('NotificationCenter / Phase 12', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates cloud notification with exact title/body and unread badge', async () => {
    const user = userEvent.setup();
    const { sse } = renderNotifications();
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '通知中心' }));
    expect(screen.getByText('暂无通知')).toBeInTheDocument();

    actEmit(sse, CLOUD_EVENT);
    expect(await screen.findByTestId('notification-badge')).toHaveTextContent('1');
    const item = screen.getByTestId('notification-item');
    expect(item).toHaveAttribute('data-unread', 'true');
    expect(within(item).getByText('云端事件 · PR 开启')).toBeInTheDocument();
    expect(within(item).getByText('#12 Add widget exporter')).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(NOTIFICATIONS_STORAGE_KEY) ?? '[]')).toHaveLength(1);
  });

  it('notifies task failures/timeouts/skipped but not success, and deduplicates by eventId', () => {
    const { sse } = renderNotifications();
    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000051', 'success', 0));
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();

    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000052', 'failed', 1));
    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000052', 'failed', 1));
    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000053', 'timeout', null));
    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000054', 'skipped', null));
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('3');

    fireEvent.click(screen.getByRole('button', { name: '通知中心' }));
    const items = screen.getAllByTestId('notification-item');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('任务已跳过 · 每日 AI 资讯');
    expect(items[0]).toHaveTextContent('退出码：—');
    expect(items[1]).toHaveTextContent('任务超时 · 每日 AI 资讯');
    expect(items[2]).toHaveTextContent('任务失败 · 每日 AI 资讯');
    expect(items[2]).toHaveTextContent('退出码：1');
  });

  it('marks read and navigates on item click, supports mark-all-read and clear', async () => {
    const user = userEvent.setup();
    const { sse } = renderNotifications();
    actEmit(sse, CLOUD_EVENT);
    actEmit(sse, taskEvent('aaaaaaaa-aaaa-4aaa-8aaa-000000000052', 'failed', 1));

    await user.click(screen.getByRole('button', { name: '通知中心' }));
    await user.click(screen.getAllByTestId('notification-item')[0]);
    expect(screen.getByTestId('location')).toHaveTextContent('/automation/console');
    expect(screen.queryByRole('dialog', { name: '通知中心' })).not.toBeInTheDocument();
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');

    await user.click(screen.getByRole('button', { name: '通知中心' }));
    await user.click(screen.getByRole('button', { name: '全部已读' }));
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '清空' }));
    expect(screen.getByText('暂无通知')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '通知设置' })).toHaveAttribute('href', '/settings');
  });

  it('persists items/preferences and tolerates invalid localStorage', async () => {
    const user = userEvent.setup();
    const first = renderNotifications();
    actEmit(first.sse, CLOUD_EVENT);
    await user.click(screen.getByRole('button', { name: '关闭云端通知' }));
    expect(screen.getByTestId('pref-cloud')).toHaveTextContent('false');
    expect(JSON.parse(window.localStorage.getItem(NOTIFICATION_SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      notifyCloud: false,
    });
    first.view.unmount();

    const second = renderNotifications();
    expect(second.sse).toBeDefined();
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');
    actEmit(second.sse, CLOUD_EVENT);
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');
    second.view.unmount();

    window.localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, '{not json');
    window.localStorage.setItem(NOTIFICATION_SETTINGS_STORAGE_KEY, '[]');
    renderNotifications();
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('pref-cloud')).toHaveTextContent('true');
  });

  it('fires browser Notification when granted and preference enabled', async () => {
    const user = userEvent.setup();
    const NotificationMock = vi.fn();
    vi.stubGlobal('Notification', Object.assign(NotificationMock, { permission: 'granted' }));

    const { sse } = renderNotifications();
    await user.click(screen.getByRole('button', { name: '开启桌面通知' }));
    actEmit(sse, CLOUD_EVENT);
    expect(NotificationMock).toHaveBeenCalledWith('云端事件 · PR 开启', {
      body: '#12 Add widget exporter',
    });
  });

  it('closes panel on Esc (restoring focus) and on outside click', async () => {
    const user = userEvent.setup();
    renderNotifications();
    const trigger = screen.getByRole('button', { name: '通知中心' });
    await user.click(trigger);
    expect(screen.getByRole('dialog', { name: '通知中心' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '通知中心' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.click(screen.getByTestId('outside'));
    expect(screen.queryByRole('dialog', { name: '通知中心' })).not.toBeInTheDocument();
  });
});

function actEmit(sse: FakeEventSource, event: Event) {
  act(() => sse.emitRepoEvent(event));
}
