import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/App';
import { createClient } from '../src/api/client';
import {
  STAR_CLICKED_KEY,
  STAR_DISMISSED_AT_KEY,
  STAR_DISMISSED_KEY,
  STAR_DONE_KEY,
  STAR_REAPPEAR_MS,
  StarPrompt,
} from '../src/components/StarPrompt';
import starPromptCss from '../src/styles/starPrompt.module.css?raw';
import { createFakeTransport } from './fakeTransport';
import { REPO_ID_1 } from './fixtures';

const STORAGE_KEYS = [
  STAR_CLICKED_KEY,
  STAR_DISMISSED_AT_KEY,
  STAR_DISMISSED_KEY,
  STAR_DONE_KEY,
];

const FIXED_NOW = 1_700_000_000_000;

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

function renderStarPrompt(options: { starred?: boolean | null; now?: () => number } = {}) {
  const transport = createFakeTransport({ starred: options.starred ?? null });
  const client = createClient(transport);
  const now = options.now ?? (() => FIXED_NOW);
  return { ...render(<StarPrompt client={client} now={now} />), transport, now };
}

function clearStorage() {
  for (const key of STORAGE_KEYS) {
    window.localStorage.removeItem(key);
  }
}

describe('StarPrompt', () => {
  beforeEach(() => {
    clearStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearStorage();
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

  it('dismisses the prompt, persists dismissed-at, and stays hidden after remount', async () => {
    installFetchStub();
    const user = userEvent.setup();
    const { unmount } = renderAt('/');
    await user.click(screen.getByTestId('star-close'));
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    const dismissedAt = window.localStorage.getItem(STAR_DISMISSED_AT_KEY);
    expect(dismissedAt).not.toBeNull();
    expect(Number(dismissedAt)).toBeGreaterThan(0);
    expect(window.localStorage.getItem(STAR_DISMISSED_KEY)).toBeNull();

    unmount();
    renderAt('/');
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
  });

  it('enters confirm state when returning to the page after clicking the link', () => {
    renderStarPrompt();
    fireEvent.click(screen.getByTestId('star-link'));
    expect(window.localStorage.getItem(STAR_CLICKED_KEY)).toBe('1');
    expect(screen.queryByTestId('star-confirm-text')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(screen.getByTestId('star-confirm-text')).toHaveTextContent('你 star 了吗？');
  });

  it('yes with starred=true shows thanks and permanently closes', async () => {
    const user = userEvent.setup();
    renderStarPrompt({ starred: true });
    fireEvent.click(screen.getByTestId('star-link'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await user.click(await screen.findByTestId('star-yes'));
    expect(await screen.findByTestId('star-thanks')).toHaveTextContent('感谢');
    expect(window.localStorage.getItem(STAR_DONE_KEY)).toBe('1');
    expect(window.localStorage.getItem(STAR_CLICKED_KEY)).toBeNull();
  });

  it('yes with starred=null trusts the user and permanently closes', async () => {
    const user = userEvent.setup();
    renderStarPrompt({ starred: null });
    fireEvent.click(screen.getByTestId('star-link'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await user.click(await screen.findByTestId('star-yes'));
    expect(await screen.findByTestId('star-thanks')).toBeInTheDocument();
    expect(window.localStorage.getItem(STAR_DONE_KEY)).toBe('1');
  });

  it('yes with starred=false shows "not starred yet" and offers the link again', async () => {
    const user = userEvent.setup();
    renderStarPrompt({ starred: false });
    fireEvent.click(screen.getByTestId('star-link'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await user.click(await screen.findByTestId('star-yes'));
    expect(await screen.findByTestId('star-not-starred')).toHaveTextContent('还没 star 哦');
    expect(screen.getByTestId('star-link')).toHaveAttribute(
      'href',
      'https://github.com/05ca2/repository-control-app',
    );
    expect(window.localStorage.getItem(STAR_DONE_KEY)).toBeNull();
  });

  it('no writes dismissed-at with injectable now()', async () => {
    const user = userEvent.setup();
    renderStarPrompt({ now: () => FIXED_NOW });
    fireEvent.click(screen.getByTestId('star-link'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await user.click(await screen.findByTestId('star-no'));
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STAR_DISMISSED_AT_KEY)).toBe(String(FIXED_NOW));
    expect(window.localStorage.getItem(STAR_CLICKED_KEY)).toBeNull();
  });

  it('closing the confirm state writes dismissed-at', async () => {
    const user = userEvent.setup();
    renderStarPrompt({ now: () => FIXED_NOW });
    fireEvent.click(screen.getByTestId('star-link'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await user.click(await screen.findByTestId('star-close'));
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STAR_DISMISSED_AT_KEY)).toBe(String(FIXED_NOW));
  });

  it('reappears 3 days after dismissed-at', () => {
    window.localStorage.setItem(STAR_DISMISSED_AT_KEY, String(FIXED_NOW));
    const first = renderStarPrompt({ now: () => FIXED_NOW + 1 });
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    first.unmount();

    renderStarPrompt({ now: () => FIXED_NOW + STAR_REAPPEAR_MS + 1 });
    expect(screen.getByTestId('star-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('star-confirm-text')).not.toBeInTheDocument();
  });

  it('respects legacy dismissed="1" by migrating to dismissed-at=now and reappearing after 3 days', () => {
    window.localStorage.setItem(STAR_DISMISSED_KEY, '1');
    const first = renderStarPrompt({ now: () => FIXED_NOW });
    expect(screen.queryByTestId('star-prompt')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STAR_DISMISSED_AT_KEY)).toBe(String(FIXED_NOW));
    first.unmount();

    renderStarPrompt({ now: () => FIXED_NOW + STAR_REAPPEAR_MS + 1 });
    expect(screen.getByTestId('star-prompt')).toBeInTheDocument();
  });

  it('uses theme tokens with no hardcoded hex colors', () => {
    expect(starPromptCss).toMatch(/var\(--/);
    expect(starPromptCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
