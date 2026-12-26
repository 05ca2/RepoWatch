import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventList } from '../src/components/EventList';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  SettingsProvider,
  parseSettings,
} from '../src/settings/SettingsContext';
import { SettingsPanel } from '../src/settings/SettingsPanel';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { FIXTURE_EVENTS } from './fixtures';

function renderSettingsHarness() {
  return render(
    <SettingsProvider>
      <ThemeProvider>
        <SettingsPanel />
        <EventList events={FIXTURE_EVENTS.slice(0, 3)} />
      </ThemeProvider>
    </SettingsProvider>,
  );
}

describe('settings', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
    document.documentElement.style.colorScheme = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parseSettings falls back to defaults per field without throwing', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{bad json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('"text"')).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings(
        JSON.stringify({
          theme: 'neon',
          accent: 'magenta',
          sidebarCollapsed: 'yes',
          timelineDensity: 42,
        }),
      ),
    ).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(JSON.stringify({ theme: 'light', accent: 'unknown' }))).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'light',
    });
    expect(
      parseSettings(
        JSON.stringify({
          theme: 'system',
          accent: 'cyan',
          sidebarCollapsed: true,
          timelineDensity: 'compact',
        }),
      ),
    ).toEqual({
      theme: 'system',
      accent: 'cyan',
      sidebarCollapsed: true,
      timelineDensity: 'compact',
    });
  });

  it('persists all four preferences and drives EventList data-density', async () => {
    const user = userEvent.setup();
    const first = renderSettingsHarness();

    expect(screen.getByRole('list', { name: '事件列表' })).toHaveAttribute(
      'data-density',
      'comfortable',
    );

    await user.click(screen.getByRole('button', { name: '打开设置' }));
    const dialog = screen.getByRole('dialog', { name: '设置' });
    await user.selectOptions(within(dialog).getByLabelText('主题'), 'light');
    await user.selectOptions(within(dialog).getByLabelText('强调色'), 'green');
    await user.selectOptions(within(dialog).getByLabelText('时间线密度'), 'compact');
    await user.click(within(dialog).getByLabelText('侧边栏折叠'));

    expect(screen.getByRole('list', { name: '事件列表' })).toHaveAttribute(
      'data-density',
      'compact',
    );
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toEqual({
      theme: 'light',
      accent: 'green',
      sidebarCollapsed: true,
      timelineDensity: 'compact',
    });

    // 重建 Provider（模拟刷新）后恢复偏好
    first.unmount();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
    document.documentElement.style.colorScheme = '';

    renderSettingsHarness();
    expect(screen.getByRole('list', { name: '事件列表' })).toHaveAttribute(
      'data-density',
      'compact',
    );
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.accent).toBe('green');

    await user.click(screen.getByRole('button', { name: '打开设置' }));
    const reopened = screen.getByRole('dialog', { name: '设置' });
    expect(within(reopened).getByLabelText('主题')).toHaveValue('light');
    expect(within(reopened).getByLabelText('强调色')).toHaveValue('green');
    expect(within(reopened).getByLabelText('时间线密度')).toHaveValue('compact');
    expect(within(reopened).getByLabelText('侧边栏折叠')).toBeChecked();
  });

  it('tolerates invalid persisted JSON and unknown values on load', () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, '{not-json');
    renderSettingsHarness();
    expect(screen.getByRole('list', { name: '事件列表' })).toHaveAttribute(
      'data-density',
      'comfortable',
    );
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.accent).toBe('blue');

    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ theme: 'weird', accent: 'nope', sidebarCollapsed: 1, timelineDensity: 'x' }),
    );
    expect(parseSettings(window.localStorage.getItem(SETTINGS_STORAGE_KEY))).toEqual(
      DEFAULT_SETTINGS,
    );
  });

  it('dialog is modal, closes on Escape and restores focus to the gear button', async () => {
    const user = userEvent.setup();
    renderSettingsHarness();
    const gear = screen.getByRole('button', { name: '打开设置' });
    await user.click(gear);
    const dialog = screen.getByRole('dialog', { name: '设置' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: '关闭设置' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument();
    expect(gear).toHaveFocus();
  });
});
