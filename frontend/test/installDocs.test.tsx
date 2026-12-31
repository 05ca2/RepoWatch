import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from '../src/i18n/LanguageContext';
import { Manual } from '../src/pages/Manual';

const COMMANDS = [
  'brew tap 05ca2/tap',
  'brew install repo-watch',
  'repo-watch start',
  'git clone https://github.com/05ca2/RepoWatch.git',
  'cd RepoWatch',
  'npm install',
  'npm run build',
  'npx repo-watch start',
];

describe('Install docs / Phase 15 Homebrew + git clone', () => {
  beforeEach(() => {
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  });

  it('shows Homebrew and git clone commands in the Chinese manual install chapter', () => {
    render(<Manual />);
    const section = document.getElementById('manual-install');
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent(
      '安装与构建',
    );
    const codes = Array.from(section!.querySelectorAll('code')).map((el) => el.textContent);
    for (const command of COMMANDS) {
      expect(codes).toContain(command);
    }
    expect(section!.textContent).toContain('127.0.0.1');
    expect(section!.textContent).toContain('6500');
    expect(section!.textContent).toContain('来源：README §2');
  });

  it('shows Homebrew and git clone commands in the English manual install chapter without CJK', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
    render(
      <LanguageProvider>
        <Manual />
      </LanguageProvider>,
    );
    const section = document.getElementById('manual-install');
    expect(section).not.toBeNull();
    expect(within(section as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Installation & Build',
    );
    const codes = Array.from(section!.querySelectorAll('code')).map((el) => el.textContent);
    for (const command of COMMANDS) {
      expect(codes).toContain(command);
    }
    expect(section!.textContent).toContain('127.0.0.1');
    expect(section!.textContent).toContain('6500');
    expect(section!.textContent).toContain('Source: README Section 2');
    expect(screen.getByTestId('manual-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
