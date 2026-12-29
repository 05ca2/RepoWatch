import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '../src/components/Sidebar';
import { SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';

function renderSidebar(initialPath = '/') {
  return render(
    <SettingsProvider>
      <ThemeProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <Sidebar />
        </MemoryRouter>
      </ThemeProvider>
    </SettingsProvider>,
  );
}

describe('Sidebar', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
  });

  it('expands with text labels and collapses to icon-only links with aria-label', async () => {
    const user = userEvent.setup();
    renderSidebar('/');
    const sidebar = screen.getByTestId('sidebar');
    const nav = screen.getByRole('navigation', { name: '主导航' });
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(nav).toBeInTheDocument();
    expect(within(nav).getByText('概览')).toBeInTheDocument();
    expect(within(nav).getByText('仓库目录')).toBeInTheDocument();
    expect(within(nav).getByText('仓库管理')).toBeInTheDocument();
    expect(within(nav).getByText('手册')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '概览' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: '自动化任务' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    for (const label of ['概览', '仓库目录', '仓库管理', '手册', '总控制台', '智能体面板']) {
      expect(within(nav).queryByText(label)).not.toBeInTheDocument();
      const link = screen.getByRole('link', { name: label });
      expect(link).toHaveAttribute('aria-label', label);
      expect(link.querySelector('svg')).not.toBeNull();
    }
    expect(screen.queryByRole('button', { name: '自动化' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '概览' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(within(nav).getByText('概览')).toBeInTheDocument();
    expect(within(nav).getByText('仓库目录')).toBeInTheDocument();
    expect(within(nav).getByText('仓库管理')).toBeInTheDocument();
    expect(within(nav).getByText('手册')).toBeInTheDocument();
  });

  it('highlights the active route with aria-current and follows navigation', async () => {
    const user = userEvent.setup();
    renderSidebar('/manage');
    const manage = screen.getByRole('link', { name: '仓库管理' });
    const overview = screen.getByRole('link', { name: '概览' });
    expect(manage).toHaveAttribute('aria-current', 'page');
    expect(overview).not.toHaveAttribute('aria-current');

    await user.click(overview);
    expect(screen.getByRole('link', { name: '概览' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '仓库管理' })).not.toHaveAttribute('aria-current');
  });

  it('highlights the manual link with aria-current on /manual', () => {
    renderSidebar('/manual');
    expect(screen.getByRole('link', { name: '手册' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '概览' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: '仓库管理' })).not.toHaveAttribute('aria-current');
  });

  it('renders the PNG brand logo in expanded and collapsed states', async () => {
    const user = userEvent.setup();
    renderSidebar('/');
    const brandLink = screen.getByRole('link', { name: 'Repo Watch 首页' });
    const logo = brandLink.querySelector('img');
    expect(logo).not.toBeNull();
    expect(logo).toHaveAttribute('alt', '');
    expect(logo?.getAttribute('src')).toBeTruthy();
    expect(brandLink.querySelector('svg')).toBeNull();

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    const collapsedLogo = screen
      .getByRole('link', { name: 'Repo Watch 首页' })
      .querySelector('img');
    expect(collapsedLogo).not.toBeNull();
  });

  it('toggles automation group expansion with aria-expanded and aria-controls', async () => {
    const user = userEvent.setup();
    renderSidebar('/automation/console');
    const group = screen.getByRole('button', { name: '自动化' });
    expect(group).toHaveAttribute('aria-expanded', 'true');
    expect(group).toHaveAttribute('aria-controls', 'automation-subnav');
    expect(group.querySelector('svg.lucide-bot')).not.toBeNull();
    expect(screen.getByRole('link', { name: '总控制台' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '智能体面板' })).not.toHaveAttribute('aria-current');
    expect(document.getElementById('automation-subnav')).not.toBeNull();

    await user.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '总控制台' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '智能体面板' })).not.toBeInTheDocument();

    await user.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '总控制台' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '智能体面板' })).toBeInTheDocument();
  });

  it('auto-expands automation group on /automation/agents and keeps sublinks reachable when collapsed', async () => {
    const user = userEvent.setup();
    renderSidebar('/automation/agents');
    const group = screen.getByRole('button', { name: '自动化' });
    expect(group).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '智能体面板' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '总控制台' })).not.toHaveAttribute('aria-current');

    await user.click(group);
    expect(group).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(screen.getByRole('link', { name: '总控制台' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '智能体面板' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '智能体面板' }).querySelector('svg')).not.toBeNull();
  });

  it('highlights 仓库目录 on /repos and /repos/:id as an independent top-level link', () => {
    const { unmount } = renderSidebar('/repos');
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '仓库管理' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: '仓库目录' }).querySelector('svg.lucide-folder-kanban')).not.toBeNull();
    unmount();

    renderSidebar('/repos/11111111-1111-4111-8111-111111111111');
    expect(screen.getByRole('link', { name: '仓库目录' })).toHaveAttribute('aria-current', 'page');
  });
});
