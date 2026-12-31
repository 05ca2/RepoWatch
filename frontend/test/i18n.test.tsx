import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiClientError } from '../src/api/errors';
import { createClient } from '../src/api/client';
import { CommandPalette } from '../src/components/CommandPalette';
import { NotificationBell } from '../src/components/NotificationBell';
import { Sidebar } from '../src/components/Sidebar';
import { StarPrompt } from '../src/components/StarPrompt';
import {
  DEFAULT_LANGUAGE,
  LanguageProvider,
  LANGUAGE_STORAGE_KEY,
  getActiveLanguage,
  parseLanguage,
  setActiveLanguage,
  useI18n,
} from '../src/i18n/LanguageContext';
import { messages } from '../src/i18n/messages';
import { NotificationProvider } from '../src/notifications/NotificationContext';
import { Agents } from '../src/pages/Agents';
import { Dashboard } from '../src/pages/Dashboard';
import { RepoCatalog } from '../src/pages/RepoCatalog';
import { ReposManage } from '../src/pages/ReposManage';
import { RunDetail } from '../src/pages/RunDetail';
import { Settings } from '../src/pages/Settings';
import { Tasks } from '../src/pages/Tasks';
import { SettingsPanel } from '../src/settings/SettingsPanel';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { ToastProvider } from '../src/toast/ToastContext';
import type { Task, TaskRun } from '../src/types';
import { describeCron, formatDateTime } from '../src/utils/format';
import { errorMessage } from '../src/api/errors';
import { createFakeTransport } from './fakeTransport';
import { FIXTURE_EVENTS } from './fixtures';

const TASK_ID = '80000000-0000-4000-8000-000000000001';
const RUN_ID = '81000000-0000-4000-8000-000000000001';
const HASH_A = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0';

const TASK: Task = {
  id: TASK_ID,
  name: 'Daily AI News',
  repoId: '10000000-0000-4000-8000-000000000001',
  agent: 'pi',
  prompt: 'Collect AI news',
  cron: '0 8 * * *',
  templateId: null,
  enabled: true,
  archived: false,
  createdAt: '2026-12-24T08:00:00.000Z',
  updatedAt: '2026-12-24T08:00:00.000Z',
  nextRunAt: '2026-12-30T08:00:00.000Z',
};

const RUN: TaskRun = {
  id: RUN_ID,
  taskId: TASK_ID,
  trigger: 'schedule',
  status: 'success',
  startedAt: '2026-12-29T08:00:00.000Z',
  finishedAt: '2026-12-29T08:01:05.000Z',
  exitCode: 0,
  commitHash: HASH_A,
  error: null,
  logTail: 'done',
};

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <LanguageProvider>
      <SettingsProvider>
        <ThemeProvider>
          <ToastProvider>
            <NotificationProvider>
              <MemoryRouter initialEntries={['/']}>{children}</MemoryRouter>
            </NotificationProvider>
          </ToastProvider>
        </ThemeProvider>
      </SettingsProvider>
    </LanguageProvider>
  );
}

function renderWithEn(element: React.ReactNode, route = '/') {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
  setActiveLanguage('en');
  return render(
    <LanguageProvider>
      <SettingsProvider>
        <ThemeProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[route]}>{element}</MemoryRouter>
          </ToastProvider>
        </ThemeProvider>
      </SettingsProvider>
    </LanguageProvider>,
  );
}

const PROBE = () => {
  const { t, language } = useI18n();
  return (
    <div>
      <span data-testid="probe-lang">{language}</span>
      <span data-testid="probe-var">{t('catalog.statsAll', { count: 3 })}</span>
      <span data-testid="probe-missing">{t('nonexistent.key')}</span>
    </div>
  );
};

describe('i18n / Phase 14 全站双语', () => {
  beforeEach(() => {
    localStorage.clear();
    setActiveLanguage('zh');
    vi.stubGlobal('fetch', vi.fn(createFakeTransport()));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    setActiveLanguage('zh');
    document.documentElement.lang = 'zh-CN';
  });

  it('exports required constants and parseLanguage rules', () => {
    expect(DEFAULT_LANGUAGE).toBe('zh');
    expect(LANGUAGE_STORAGE_KEY).toBe('repo-watch-language');
    expect(parseLanguage(null)).toBe('zh');
    expect(parseLanguage('fr')).toBe('zh');
    expect(parseLanguage('')).toBe('zh');
    expect(parseLanguage('zh')).toBe('zh');
    expect(parseLanguage('en')).toBe('en');
  });

  it('has identical zh/en key sets with non-empty values and supports t placeholders/fallback', () => {
    const zhKeys = Object.keys(messages.zh).sort();
    const enKeys = Object.keys(messages.en).sort();
    expect(zhKeys).toEqual(enKeys);
    for (const key of zhKeys) {
      expect(messages.zh[key].length).toBeGreaterThan(0);
      expect(messages.en[key].length).toBeGreaterThan(0);
    }
    render(
      <LanguageProvider>
        <PROBE />
      </LanguageProvider>,
    );
    expect(screen.getByTestId('probe-lang')).toHaveTextContent('zh');
    expect(screen.getByTestId('probe-var')).toHaveTextContent('全部：3');
    expect(screen.getByTestId('probe-missing')).toHaveTextContent('nonexistent.key');
    expect(getActiveLanguage()).toBe('zh');
  });

  it('switches Settings via /settings language selector without polluting repo-watch-settings', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <Wrapper>
        <Settings />
      </Wrapper>,
    );
    expect(screen.getByRole('heading', { level: 1, name: '设置' })).toBeInTheDocument();
    expect(screen.getByLabelText('语言')).toHaveValue('zh');

    await user.selectOptions(screen.getByLabelText('语言'), 'en');
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    for (const title of ['Appearance & Layout', 'Notifications', 'Shortcuts', 'About & Data']) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
    expect(document.documentElement.lang).toBe('en');
    expect(localStorage.getItem('repo-watch-language')).toBe('en');
    const storedSettings = localStorage.getItem('repo-watch-settings');
    expect(storedSettings === null || !storedSettings.includes('language')).toBe(true);
    expect(screen.getByRole('link', { name: 'View User Manual' })).toBeInTheDocument();

    unmount();
    render(
      <Wrapper>
        <Settings />
      </Wrapper>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByLabelText('Language')).toHaveValue('en');

    await user.selectOptions(screen.getByLabelText('Language'), 'zh');
    expect(screen.getByRole('heading', { level: 1, name: '设置' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(localStorage.getItem('repo-watch-language')).toBe('zh');
  });

  it('renders Sidebar, SettingsPanel, CommandPalette, NotificationBell and StarPrompt in English', async () => {
    const user = userEvent.setup();
    renderWithEn(
      <>
        <Sidebar />
        <SettingsPanel />
        <CommandPalette />
        <NotificationBell />
        <StarPrompt now={() => Date.now()} />
      </>,
    );
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    for (const label of ['Overview', 'Repositories', 'Manage', 'Console', 'Agents', 'Manual', 'Settings']) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(screen.getByRole('heading', { name: 'Personalization' })).toBeInTheDocument();
    expect(screen.getByLabelText('Sidebar collapsed')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Open command palette' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open command palette' }));
    const palette = screen.getByRole('dialog', { name: 'Command Palette' });
    expect(within(palette).getByLabelText('Search repositories, tasks or events')).toBeInTheDocument();
    expect(within(palette).getByText('Navigation')).toBeInTheDocument();
    await user.keyboard('{Escape}');

    expect(screen.getByRole('button', { name: 'Notification center' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Notification center' }));
    const bellPanel = screen.getByRole('dialog', { name: 'Notification center' });
    expect(within(bellPanel).getByText('No notifications')).toBeInTheDocument();
    expect(within(bellPanel).getByText('Notification settings')).toBeInTheDocument();

    const star = screen.getByTestId('star-prompt');
    expect(star.textContent).not.toMatch(/[\u4e00-\u9fff]/);
    expect(star).toHaveTextContent('Like Repo Watch?');
  });

  it('renders Dashboard, RepoCatalog and ReposManage in English without CJK', async () => {
    const transport = createFakeTransport({
      tasks: [TASK],
      taskRuns: { [TASK_ID]: [RUN] },
      webhookDeliveries: [
        {
          id: 'd0000000-0000-4000-8000-000000000001',
          platform: 'github',
          deliveryId: 'smoke-13',
          eventType: 'push',
          outcome: 'invalid_signature',
          statusCode: 401,
          repoId: null,
          eventId: null,
          summary: '签名或令牌校验失败',
          receivedAt: '2026-12-29T10:00:00.000Z',
        },
      ],
    });
    const client = createClient(transport);
    renderWithEn(<Dashboard client={client} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Repository Overview' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Event Statistics' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Activity Trends' })).toBeInTheDocument();
    expect(screen.getByTestId('stat-total')).toHaveTextContent('Total Events');
    await waitFor(() => expect(screen.getByTestId('trend-bars')).toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders RepoCatalog and ReposManage delivery history in English without CJK', async () => {
    const client = createClient(createFakeTransport({
      webhookDeliveries: [
        {
          id: 'd0000000-0000-4000-8000-000000000001',
          platform: 'github',
          deliveryId: 'smoke-13',
          eventType: 'push',
          outcome: 'invalid_signature',
          statusCode: 401,
          repoId: null,
          eventId: null,
          summary: '签名或令牌校验失败',
          receivedAt: '2026-12-29T10:00:00.000Z',
        },
      ],
    }));
    const { unmount } = renderWithEn(<RepoCatalog client={client} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Repository Catalog' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Status filter' })).toBeInTheDocument();
    expect(screen.getByTestId('repo-catalog-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
    unmount();

    renderWithEn(<ReposManage client={client} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Manage Repositories' })).toBeInTheDocument();
    const deliverySection = await screen.findByTestId('webhook-deliveries-section');
    expect(within(deliverySection).getByRole('heading', { name: 'Delivery History' })).toBeInTheDocument();
    expect(within(deliverySection).getByRole('button', { name: 'Refresh deliveries' })).toBeInTheDocument();
    expect(within(deliverySection).getByRole('button', { name: 'Clear delivery history' })).toBeInTheDocument();
    expect(within(deliverySection).getByText('Invalid signature')).toBeInTheDocument();
    expect(within(deliverySection).getByText('Signature or token verification failed')).toBeInTheDocument();
    expect(deliverySection.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders Tasks, Agents and RunDetail in English without CJK', async () => {
    const client = createClient(createFakeTransport({
      tasks: [TASK],
      taskRuns: { [TASK_ID]: [RUN] },
      taskRunLogs: { [RUN_ID]: { log: 'full log content' } },
    }));
    const { unmount } = renderWithEn(<Tasks client={client} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Automation Console' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Task' })).toBeInTheDocument();
    expect(screen.getByTestId('tasks-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
    unmount();

    const agentsView = renderWithEn(<Agents client={client} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Agents Panel' })).toBeInTheDocument();
    expect(screen.getByTestId('agents-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
    agentsView.unmount();

    renderWithEn(
      <Routes>
        <Route
          path="/automation/console/runs/:taskId/:runId"
          element={<RunDetail client={client} />}
        />
      </Routes>,
      `/automation/console/runs/${TASK_ID}/${RUN_ID}`,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Run Details' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Console' })).toBeInTheDocument();
    await screen.findByTestId('run-detail-task-name');
    expect(screen.getByTestId('run-detail-status')).toHaveTextContent('Success');
    expect(screen.getByTestId('run-detail-meta')).toHaveTextContent('Trigger: Schedule');
    expect(screen.getByTestId('run-detail-meta')).toHaveTextContent('Duration: 1m 5s');
    expect(screen.getByRole('heading', { name: 'Logs' })).toBeInTheDocument();
    expect(screen.getByTestId('run-detail-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('localizes format.ts and errors.ts by active language', () => {
    setActiveLanguage('zh');
    expect(describeCron('0 8 * * *')).toBe('每天 8:00');
    expect(describeCron('*/5 * * * *')).toBe('每 5 分钟');
    expect(formatDateTime(null)).toBe('尚未同步');
    expect(errorMessage(new ApiClientError('REPO_NOT_FOUND', 'raw', 404))).toBe('仓库不存在');
    expect(errorMessage(new ApiClientError('UNKNOWN_CODE', '', 500))).toBe('请求失败');
    expect(errorMessage(new ApiClientError('FILE_TOO_LARGE', '', 413, { limitBytes: 50 * 1024 * 1024 }))).toBe('超过 50MB 仅可下载');

    setActiveLanguage('en');
    expect(describeCron('0 8 * * *')).toBe('Every day at 8:00');
    expect(describeCron('*/5 * * * *')).toBe('Every 5 minutes');
    expect(formatDateTime(null)).toBe('Not synced yet');
    expect(errorMessage(new ApiClientError('REPO_NOT_FOUND', 'raw', 404))).toBe('Repository not found');
    expect(errorMessage(new ApiClientError('UNKNOWN_CODE', '', 500))).toBe('Request failed');
    expect(errorMessage(new ApiClientError('FILE_TOO_LARGE', '', 413, { limitBytes: 50 * 1024 * 1024 }))).toBe('Over 50MB, download only');
    expect(errorMessage(new ApiClientError('CLOUD_RATE_LIMITED', '', 429, { retryAfterMs: 2000 }))).toContain('retry in about 2s');
  });

  it('localizes webhook tunnel hint, Tasks filter counts and OverviewCharts category percentages', async () => {
    const gitFixture = FIXTURE_EVENTS.find((event) => event.category === 'git')!;
    const events = Array.from({ length: 16 }, (_, index) => {
      const base = index < 13 ? FIXTURE_EVENTS[0] : gitFixture;
      return {
        ...base,
        id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(index + 1).padStart(12, '0')}`,
        seq: index + 1,
      };
    });
    const client = createClient(createFakeTransport({ events }));

    // en：Webhook 隧道提示为英文
    const enManage = renderWithEn(<ReposManage client={client} />);
    await screen.findByTestId('webhook-tunnel-hint');
    expect(screen.getByTestId('webhook-tunnel-hint')).toHaveTextContent(
      'A publicly reachable URL is required: forward ngrok/cloudflared/nginx to 127.0.0.1:6500 and expose only the /api/webhooks/github and /api/webhooks/gitlab paths.',
    );
    expect(screen.getByTestId('webhook-tunnel-hint').textContent).not.toMatch(/[\u4e00-\u9fff]/);
    enManage.unmount();

    // zh：仍显示后端返回的中文隧道提示
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    setActiveLanguage('zh');
    render(
      <LanguageProvider>
        <SettingsProvider>
          <ThemeProvider>
            <ToastProvider>
              <MemoryRouter>
                <ReposManage client={client} />
              </MemoryRouter>
            </ToastProvider>
          </ThemeProvider>
        </SettingsProvider>
      </LanguageProvider>,
    );
    await screen.findByTestId('webhook-tunnel-hint');
    expect(screen.getByTestId('webhook-tunnel-hint')).toHaveTextContent(
      '需公网可达，隧道只暴露 /api/webhooks/* 两个路径',
    );

    // en：Tasks 筛选按钮与 OverviewCharts 分类百分比使用半角括号
    const enTasks = renderWithEn(<Tasks client={createClient(createFakeTransport())} />);
    expect(await screen.findByTestId('task-filter-all')).toHaveTextContent('All (0)');
    expect(screen.getByTestId('task-filter-all').textContent).not.toMatch(/[\u4e00-\u9fff（）]/);
    enTasks.unmount();

    const enDashboard = renderWithEn(<Dashboard client={client} />);
    expect(await screen.findByTestId('category-row-file')).toHaveTextContent('13 (81%)');
    expect(screen.getByTestId('category-row-file').textContent).not.toMatch(/[\u4e00-\u9fff（）]/);
    enDashboard.unmount();

    // zh：全角括号保持不变
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
    setActiveLanguage('zh');
    render(
      <LanguageProvider>
        <SettingsProvider>
          <ThemeProvider>
            <ToastProvider>
              <MemoryRouter>
                <Tasks client={createClient(createFakeTransport())} />
              </MemoryRouter>
            </ToastProvider>
          </ThemeProvider>
        </SettingsProvider>
      </LanguageProvider>,
    );
    expect(await screen.findByTestId('task-filter-all')).toHaveTextContent('全部（0）');
  });
});
