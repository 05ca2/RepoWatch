import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { LanguageProvider, LANGUAGE_STORAGE_KEY } from '../src/i18n/LanguageContext';
import { Manual } from '../src/pages/Manual';

const EN_CHAPTER_TITLES = [
  'Product Overview',
  'Requirements',
  'Installation & Build',
  'CLI Commands',
  'Data Storage',
  'Features',
  'Security',
  'Testing',
  'Quick Start',
];

const ANCHORS = [
  'manual-intro',
  'manual-requirements',
  'manual-install',
  'manual-cli',
  'manual-storage',
  'manual-features',
  'manual-security',
  'manual-testing',
  'manual-quickstart',
];

const STORAGE_FILES = [
  'events.jsonl',
  'events.db',
  'fp-cache.db',
  'config.json',
  'tokens.json',
  'repo-watch.pid',
  'mirrors/',
  'task-logs/',
];

const CLI_COMMANDS = [
  'repo-watch start',
  'repo-watch stop',
  'repo-watch status',
  'repo-watch register',
  'repo-watch list',
  'repo-watch archive',
  'repo-watch rebuild',
];

const AGENT_IDS = [
  'pi', 'codebuddy', 'codex', 'claude', 'opencode', 'gemini', 'cursor-agent',
  'goose', 'grok', 'qoder', 'aider', 'trae', 'zcode', 'copilot', 'kimi',
];

function renderEnglishManual() {
  return render(
    <LanguageProvider>
      <Manual />
    </LanguageProvider>,
  );
}

describe('English User Manual / Phase 14', () => {
  beforeEach(() => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en');
  });

  it('renders a section root (not main) with single h1 User Manual and 9 English h2 chapters in order', () => {
    renderEnglishManual();
    const page = screen.getByTestId('manual-page');
    expect(page.tagName).toBe('SECTION');
    expect(screen.queryByRole('main')).not.toBeInTheDocument();

    const headings = screen.getAllByRole('heading');
    const h1s = headings.filter((el) => el.tagName === 'H1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('User Manual');

    const h2s = screen.getAllByRole('heading', { level: 2 });
    expect(h2s.map((el) => el.textContent)).toEqual(EN_CHAPTER_TITLES);
  });

  it('keeps all 9 anchors and -title ids', () => {
    renderEnglishManual();
    for (const anchor of ANCHORS) {
      expect(document.getElementById(anchor)).not.toBeNull();
      expect(document.getElementById(`${anchor}-title`)).not.toBeNull();
    }
    expect(document.getElementById('manual-intro-title')).toHaveTextContent('Product Overview');
  });

  it('covers CLI commands, REPO_WATCH_HOME and all 8 storage entries', () => {
    renderEnglishManual();
    const storage = document.getElementById('manual-storage')!;
    const cli = document.getElementById('manual-cli')!;
    const storageCodes = Array.from(storage.querySelectorAll('code')).map((el) => el.textContent);
    const cliCodes = Array.from(cli.querySelectorAll('code')).map((el) => el.textContent);
    for (const file of STORAGE_FILES) expect(storageCodes).toContain(file);
    for (const command of CLI_COMMANDS) expect(cliCodes).toContain(command);
    expect(cli.textContent).toContain('--no-open');
    expect(cli.textContent).toContain('REPO_WATCH_HOME');
  });

  it('covers features, run details, webhook deliveries, agents, security and testing', () => {
    renderEnglishManual();
    const features = document.getElementById('manual-features')!;
    const security = document.getElementById('manual-security')!;
    const testing = document.getElementById('manual-testing')!;
    const quickstart = document.getElementById('manual-quickstart')!;
    const featureCodes = Array.from(features.querySelectorAll('code')).map((el) => el.textContent);
    for (const id of AGENT_IDS) expect(featureCodes).toContain(id);

    const featureText = features.textContent ?? '';
    for (const needle of [
      'POST /api/webhooks/github',
      'POST /api/webhooks/gitlab',
      '/automation/console/runs/:taskId/:runId',
      'CANCELLED_BY_USER',
      '200,000',
      'webhook_deliveries',
      'Language',
      'GET /api/search?q=&limit=5',
      'GET /api/stats/overview?days=30',
      '422 AGENT_NOT_FOUND',
      'detection only',
      '30s',
      '5min',
    ]) {
      expect(featureText).toContain(needle);
    }
    expect(security.textContent).toContain('HMAC-SHA256');
    expect(security.textContent).toContain('shell: false');
    expect(security.textContent).toContain('--flag=<prompt>');
    expect(security.textContent).toContain('127.0.0.1');
    expect(testing.textContent).toContain('bash scripts/test.sh');
    expect(testing.textContent).toContain('npm run ci');
    expect(testing.textContent).toContain('cd e2e && npx playwright test');
    expect(quickstart.textContent).toContain('http://127.0.0.1:6500');
    expect(within(quickstart).getByText(/How to fill in a local path/)).toBeInTheDocument();
    expect(within(quickstart).getByText(/How to fill in a PAT/)).toBeInTheDocument();
  });

  it('contains no CJK characters in the entire English manual', () => {
    renderEnglishManual();
    expect(screen.getByTestId('manual-page').textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
