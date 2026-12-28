import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App';
import starPromptCss from '../src/styles/starPrompt.module.css?raw';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';

const STORAGE_KEY = 'repo-watch-star-dismissed';

function installFetchStub() {
  const transport = createFakeTransport();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => transport(input, init)));
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('StarPrompt', () => {
  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.removeItem(STORAGE_KEY);
  });

  it.each(['/', `/repos/${REPO_ID_1}`, '/manage'])(
    'renders the GitHub star prompt on %s via Layout',
    (path) => {
      installFetchStub();
      renderAt(path);
      const prompt = screen.getByTestId('star-prompt');
      expect(prompt).toBeInTheDocument();
      expect(prompt.textContent).toContain('GitHub');
      expect(prompt.textContent).toContain('⭐');
      const link = screen.getByTestId('star-link');
      expect(link).toHaveAttribute('href', 'https://github.com/05ca2/repository-control-app');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(link.getAttribute('rel')).toContain('noreferrer');
    },
  );

  it('dismisses the prompt, persists to localStorage, and stays hidden after remount', async () => {
    installFetchStub();
    const user = userEvent.setup();
    const { unmount } = renderAt('/');
    await user.click(screen.getByTestId('star-close'));
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('1');

    unmount();
    renderAt('/');
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
  });

  it('uses theme tokens with no hardcoded hex colors', () => {
    expect(starPromptCss).toMatch(/var\(--/);
    expect(starPromptCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
