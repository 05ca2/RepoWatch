import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AutomationSettingsProvider } from '../src/automation/AutomationContext';
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from '../src/i18n/LanguageContext';
import { Settings } from '../src/pages/Settings';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { NotificationProvider } from '../src/notifications/NotificationContext';
import { ToastProvider } from '../src/toast/ToastContext';
import { Sidebar } from '../src/components/Sidebar';
import { createClient } from '../src/api/client';
import { createFakeTransport, type FakeTransport } from './fakeTransport';

function Providers({
  children,
  transport,
  route = '/',
}: {
  children: React.ReactNode;
  transport: FakeTransport;
  route?: string;
}) {
  return (
    <LanguageProvider>
      <AutomationSettingsProvider client={createClient(transport)}>
        <SettingsProvider>
          <ThemeProvider>
            <ToastProvider>
              <NotificationProvider>
                <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
              </NotificationProvider>
            </ToastProvider>
          </ThemeProvider>
        </SettingsProvider>
      </AutomationSettingsProvider>
    </LanguageProvider>
  );
}

function renderSidebar(transport = createFakeTransport()) {
  render(
    <Providers transport={transport}>
      <Sidebar />
    </Providers>,
  );
  return transport;
}

function renderSettings(transport = createFakeTransport()) {
  render(
    <Providers transport={transport} route="/settings">
      <Settings />
    </Providers>,
  );
  return transport;
}

describe('Automation panel & sync settings / Phase 16', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('places the panel after nav and toggles automation switches via PATCH', async () => {
    const user = userEvent.setup();
    const transport = renderSidebar();
    const aside = screen.getByTestId('sidebar');
    const nav = screen.getByRole('navigation', { name: '主导航' });
    const panel = screen.getByTestId('sidebar-automation-panel');
    const children = Array.from(aside.children);
    expect(children.indexOf(nav)).toBeLessThan(children.indexOf(panel));
    expect(children.indexOf(panel)).toBeLessThan(
      children.indexOf(screen.getByRole('button', { name: '折叠侧边栏' })),
    );

    const realtime = screen.getByTestId('sidebar-toggle-realtime');
    const scheduled = screen.getByTestId('sidebar-toggle-scheduled');
    expect(realtime).toHaveAttribute('role', 'switch');
    expect(realtime).toHaveAttribute('aria-checked', 'true');
    expect(scheduled).toHaveAttribute('aria-checked', 'true');

    await user.click(realtime);
    await waitFor(() => expect(realtime).toHaveAttribute('aria-checked', 'false'));
    const patch1 = transport.calls.find(
      (call) => call.method === 'PATCH' && call.path === '/api/automation/settings',
    );
    expect(patch1?.body).toEqual({ realtimeAutomationEnabled: false });

    await user.click(scheduled);
    await waitFor(() => expect(scheduled).toHaveAttribute('aria-checked', 'false'));
    const patches = transport.calls.filter(
      (call) => call.method === 'PATCH' && call.path === '/api/automation/settings',
    );
    expect(patches[patches.length - 1]?.body).toEqual({ scheduledAutomationEnabled: false });
  });

  it('keeps switch state on PATCH failure', async () => {
    const user = userEvent.setup();
    renderSidebar(createFakeTransport({ automationSettingsError: { status: 500, code: 'INTERNAL_ERROR' } }));
    const realtime = screen.getByTestId('sidebar-toggle-realtime');
    await user.click(realtime);
    await waitFor(() => {
      expect(realtime).toHaveAttribute('aria-checked', 'true');
    });
  });

  it('persists distribution ratio independently of repo-watch-settings and restores on remount', () => {
    renderSidebar();
    const slider = screen.getByTestId('sidebar-automation-distribution');
    expect(slider).toHaveAttribute('aria-label', '分布');
    expect(slider).toHaveValue('35');
    expect(screen.getByTestId('sidebar').style.getPropertyValue('--sidebar-automation-ratio')).toBe('35%');

    fireEvent.change(slider, { target: { value: '50' } });
    expect(slider).toHaveValue('50');
    expect(screen.getByTestId('sidebar').style.getPropertyValue('--sidebar-automation-ratio')).toBe('50%');
    expect(localStorage.getItem('repo-watch-sidebar-automation')).toBe('{"ratio":50}');
    const storedSettings = localStorage.getItem('repo-watch-settings');
    expect(storedSettings === null || !storedSettings.includes('ratio')).toBe(true);

    localStorage.setItem('repo-watch-sidebar-automation', 'not-json');
    renderSidebar();
    expect(screen.getAllByTestId('sidebar-automation-distribution')[1]).toHaveValue('35');
  });

  it('hides distribution slider but keeps compact switches when sidebar collapses', async () => {
    const user = userEvent.setup();
    renderSidebar();
    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(screen.queryByTestId('sidebar-automation-distribution')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-toggle-realtime')).toHaveAttribute('aria-label', '实时监测自动化');
    expect(screen.getByTestId('sidebar-toggle-scheduled')).toHaveAttribute('aria-label', '定时自动化');
  });

  it('shows Sync section in Settings and updates syncIntervalMs via PATCH', async () => {
    const user = userEvent.setup();
    const transport = renderSettings();
    for (const title of ['外观与布局', '通知', '快捷键', '关于与数据', '同步']) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
    const select = screen.getByLabelText('同步间隔');
    expect(select).toHaveValue('180000');

    await user.selectOptions(select, '60000');
    await waitFor(() => expect(select).toHaveValue('60000'));
    let patches = transport.calls.filter(
      (call) => call.method === 'PATCH' && call.path === '/api/automation/settings',
    );
    expect(patches[patches.length - 1]?.body).toEqual({ syncIntervalMs: 60000 });

    await user.selectOptions(select, '300000');
    await waitFor(() => expect(select).toHaveValue('300000'));
    await user.selectOptions(select, '600000');
    await waitFor(() => expect(select).toHaveValue('600000'));
    patches = transport.calls.filter(
      (call) => call.method === 'PATCH' && call.path === '/api/automation/settings',
    );
    expect(patches.map((call) => call.body.syncIntervalMs)).toEqual([60000, 300000, 600000]);
  });

  it('renders sidebar panel and Settings sync section in English without CJK', async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    const transport = createFakeTransport();
    const { unmount } = render(
      <Providers transport={transport}>
        <Sidebar />
      </Providers>,
    );
    const panel = screen.getByTestId('sidebar-automation-panel');
    expect(within(panel).getByRole('switch', { name: 'Realtime Watch Automation' })).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: 'Scheduled Automation' })).toBeInTheDocument();
    expect(within(panel).getByTestId('sidebar-automation-distribution')).toHaveAttribute(
      'aria-label',
      'Distribution',
    );
    expect(panel.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    unmount();

    render(
      <Providers transport={transport} route="/settings">
        <Settings />
      </Providers>,
    );
    expect(screen.getByRole('heading', { name: 'Sync' })).toBeInTheDocument();
    expect(screen.getByLabelText('Sync interval')).toHaveValue('180000');
    expect(screen.getByText('3 minutes (default)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sync' }).closest('section')!.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
