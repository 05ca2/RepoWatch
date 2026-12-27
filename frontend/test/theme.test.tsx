import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import tokensCss from '../src/theme/tokens.css?raw';
import { SETTINGS_STORAGE_KEY, SettingsProvider } from '../src/settings/SettingsContext';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { SettingsPanel } from '../src/settings/SettingsPanel';

type MediaListener = (event: { matches: boolean; media: string }) => void;

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<MediaListener>();
  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, cb: MediaListener) => {
      listeners.add(cb);
    },
    removeEventListener: (_type: string, cb: MediaListener) => {
      listeners.delete(cb);
    },
    addListener: (cb: MediaListener) => {
      listeners.add(cb);
    },
    removeListener: (cb: MediaListener) => {
      listeners.delete(cb);
    },
    dispatchEvent: () => true,
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mql as unknown as MediaQueryList),
  );
  return {
    setMatches(next: boolean) {
      matches = next;
      listeners.forEach((listener) => listener({ matches: next, media: mql.media }));
    },
  };
}

function renderThemeHarness() {
  return render(
    <SettingsProvider>
      <ThemeProvider>
        <SettingsPanel />
      </ThemeProvider>
    </SettingsProvider>,
  );
}

describe('theme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
    document.documentElement.style.colorScheme = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defaults to dark theme on mount', () => {
    renderThemeHarness();
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('dark');
    expect(root.dataset.accent).toBe('blue');
    expect(root.style.colorScheme).toBe('dark');
  });

  it('switches light/dark immediately and updates accent data-accent', async () => {
    const user = userEvent.setup();
    renderThemeHarness();
    await user.click(screen.getByRole('button', { name: '打开设置' }));
    const dialog = screen.getByRole('dialog', { name: '设置' });

    await user.selectOptions(within(dialog).getByLabelText('主题'), 'light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');

    await user.selectOptions(within(dialog).getByLabelText('主题'), 'dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    for (const accent of ['green', 'purple', 'orange', 'cyan', 'blue']) {
      await user.selectOptions(within(dialog).getByLabelText('强调色'), accent);
      expect(document.documentElement.dataset.accent).toBe(accent);
    }
  });

  it('follows system color scheme and reacts to matchMedia change events', async () => {
    const media = mockMatchMedia(false);
    const user = userEvent.setup();
    renderThemeHarness();
    await user.click(screen.getByRole('button', { name: '打开设置' }));
    await user.selectOptions(screen.getByLabelText('主题'), 'system');
    expect(document.documentElement.dataset.theme).toBe('light');

    act(() => {
      media.setMatches(true);
    });
    expect(document.documentElement.dataset.theme).toBe('dark');

    act(() => {
      media.setMatches(false);
    });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('restores persisted theme and accent after unmount and re-render (simulated refresh)', async () => {
    const user = userEvent.setup();
    const first = renderThemeHarness();
    await user.click(screen.getByRole('button', { name: '打开设置' }));
    await user.selectOptions(screen.getByLabelText('主题'), 'light');
    await user.selectOptions(screen.getByLabelText('强调色'), 'orange');
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      theme: 'light',
      accent: 'orange',
    });
    first.unmount();

    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.accent;
    document.documentElement.style.colorScheme = '';

    renderThemeHarness();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.accent).toBe('orange');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  describe('tokens.css WCAG contrast', () => {
    const css = tokensCss.replace(/\/\*[\s\S]*?\*\//g, '');

    function extractTokens(selector: string): Record<string, string> {
      const start = css.indexOf(`${selector} {`);
      expect(start).toBeGreaterThanOrEqual(0);
      const end = css.indexOf('}', start);
      const block = css.slice(start, end);
      const tokens: Record<string, string> = {};
      for (const declaration of block.split(';')) {
        const match = /(--[\w-]+)\s*:\s*([^;]+)/.exec(declaration);
        if (match) {
          tokens[match[1]] = match[2].trim();
        }
      }
      return tokens;
    }

    function parseColor(value: string): [number, number, number] {
      const hex6 = /^#([0-9a-fA-F]{6})$/.exec(value);
      if (hex6) {
        const raw = hex6[1];
        return [
          parseInt(raw.slice(0, 2), 16),
          parseInt(raw.slice(2, 4), 16),
          parseInt(raw.slice(4, 6), 16),
        ];
      }
      const hex3 = /^#([0-9a-fA-F]{3})$/.exec(value);
      if (hex3) {
        const raw = hex3[1];
        return [
          parseInt(raw[0] + raw[0], 16),
          parseInt(raw[1] + raw[1], 16),
          parseInt(raw[2] + raw[2], 16),
        ];
      }
      const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(value);
      if (rgb) {
        return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      }
      throw new Error(`unsupported color literal: ${value}`);
    }

    function luminance(color: [number, number, number]): number {
      const [r, g, b] = color.map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.03928
          ? normalized / 12.92
          : Math.pow((normalized + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }

    function contrastRatio(foreground: string, background: string): number {
      const l1 = luminance(parseColor(foreground));
      const l2 = luminance(parseColor(background));
      const lighter = Math.max(l1, l2);
      const darker = Math.min(l1, l2);
      return (lighter + 0.05) / (darker + 0.05);
    }

    it('uses literal colors only (no var() chaining) in tokens.css', () => {
      expect(css).not.toContain('var(');
    });

    it('meets WCAG AA 4.5:1 for --text and --text-muted on --bg in dark and light', () => {
      const dark = extractTokens(':root');
      const light = extractTokens("[data-theme='light']");
      for (const theme of [dark, light]) {
        expect(theme['--bg']).toBeTruthy();
        expect(theme['--text']).toBeTruthy();
        expect(theme['--text-muted']).toBeTruthy();
        expect(contrastRatio(theme['--text'], theme['--bg'])).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(theme['--text-muted'], theme['--bg'])).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('defines highlight tokens as 6-digit hex literals and meets 4.5:1 on --bg-elevated in dark and light', () => {
      const hlTokens = ['--hl-keyword', '--hl-string', '--hl-number', '--hl-comment', '--hl-title'];
      const dark = extractTokens(':root');
      const light = extractTokens("[data-theme='light']");
      for (const theme of [dark, light]) {
        expect(theme['--bg-elevated']).toBeTruthy();
        for (const token of hlTokens) {
          const value = theme[token];
          expect(value, `${token} should be defined`).toBeTruthy();
          // 禁 var() 链 / hsl() / 8 位 hex：仅接受 #rrggbb 字面量
          expect(value).toMatch(/^#[0-9a-fA-F]{6}$/);
          expect(contrastRatio(value, theme['--bg-elevated'])).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });
});
