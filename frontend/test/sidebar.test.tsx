import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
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
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeInTheDocument();
    expect(screen.getByText('概览')).toBeInTheDocument();
    expect(screen.getByText('仓库管理')).toBeInTheDocument();
    expect(screen.getByText('手册')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '概览' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(screen.queryByText('概览')).not.toBeInTheDocument();
    expect(screen.queryByText('仓库管理')).not.toBeInTheDocument();
    expect(screen.queryByText('手册')).not.toBeInTheDocument();
    for (const label of ['概览', '仓库管理', '手册']) {
      const link = screen.getByRole('link', { name: label });
      expect(link).toHaveAttribute('aria-label', label);
      expect(link.querySelector('svg')).not.toBeNull();
    }
    expect(screen.getByRole('link', { name: '概览' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByText('概览')).toBeInTheDocument();
    expect(screen.getByText('仓库管理')).toBeInTheDocument();
    expect(screen.getByText('手册')).toBeInTheDocument();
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
});
