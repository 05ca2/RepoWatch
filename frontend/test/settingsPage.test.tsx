import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { NotificationProvider } from '../src/notifications/NotificationContext';
import { Settings } from '../src/pages/Settings';
import { SETTINGS_STORAGE_KEY } from '../src/settings/SettingsContext';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';

function renderSettings() {
  return render(
    <SettingsProvider>
      <ThemeProvider>
        <NotificationProvider>
          <MemoryRouter initialEntries={['/settings']}>
            <Settings />
          </MemoryRouter>
        </NotificationProvider>
      </ThemeProvider>
    </SettingsProvider>,
  );
}

describe('Settings page / Phase 12', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders four sections with appearance, notifications, shortcuts and about', () => {
    renderSettings();
    expect(screen.getByTestId('settings-page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '设置' })).toBeInTheDocument();
    for (const title of ['外观与布局', '通知', '快捷键', '关于与数据']) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    }
    expect(screen.getByText('Repo Watch v1.0.0')).toBeInTheDocument();
    expect(screen.getByText('~/.repository-control')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '查看站内用户手册' })).toHaveAttribute('href', '/manual');
    expect(screen.getByText('⌘K / Ctrl+K')).toBeInTheDocument();
    expect(screen.getByText('打开命令面板')).toBeInTheDocument();
  });

  it('updates appearance settings and persists to repo-watch-settings', async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.selectOptions(screen.getByLabelText('主题'), 'light');
    expect(document.documentElement.dataset.theme).toBe('light');
    await user.selectOptions(screen.getByLabelText('强调色'), 'purple');
    expect(document.documentElement.dataset.accent).toBe('purple');
    await user.selectOptions(screen.getByLabelText('时间线密度'), 'compact');
    await user.click(screen.getByLabelText('侧边栏折叠'));

    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      theme: 'light',
      accent: 'purple',
      timelineDensity: 'compact',
      sidebarCollapsed: true,
    });
  });

  it('shows unsupported permission status when Notification is unavailable', () => {
    renderSettings();
    expect(screen.getByTestId('notification-permission')).toHaveTextContent('浏览器通知权限：不支持');
  });

  it('persists notification preferences and calls requestPermission on default permission', async () => {
    const user = userEvent.setup();
    const requestPermission = vi.fn(async () => {
      Object.assign(NotificationMock, { permission: 'granted' });
      return 'granted';
    });
    const NotificationMock = Object.assign(vi.fn(), {
      permission: 'default',
      requestPermission,
    });
    vi.stubGlobal('Notification', NotificationMock);

    renderSettings();
    expect(screen.getByTestId('notification-permission')).toHaveTextContent('浏览器通知权限：未授权');
    await user.click(screen.getByLabelText('浏览器桌面通知'));
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('notification-permission')).toHaveTextContent('浏览器通知权限：已授权');
    await user.click(screen.getByLabelText('云端事件通知'));
    await user.click(screen.getByLabelText('任务失败通知'));

    expect(
      JSON.parse(window.localStorage.getItem('repo-watch-notification-settings') ?? '{}'),
    ).toEqual({
      browserNotifications: true,
      notifyCloud: false,
      notifyTaskFailure: false,
    });
  });

  it('shows denied permission status', () => {
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'denied' }));
    renderSettings();
    expect(screen.getByTestId('notification-permission')).toHaveTextContent('浏览器通知权限：已拒绝');
  });
});
