import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { Manual } from '../src/pages/Manual';

const CHAPTER_TITLES = [
  '产品简介',
  '环境要求',
  '安装与构建',
  'CLI 命令',
  '数据存储',
  '功能说明',
  '安全说明',
  '测试说明',
  '快速上手',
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

const STORAGE_FILES = [
  'events.jsonl',
  'events.db',
  'fp-cache.db',
  'config.json',
  'repo-watch.pid',
];

describe('Manual page', () => {
  it('renders a section root (not main) with a single h1 and 9 verbatim h2 chapters', () => {
    render(<Manual />);
    const page = screen.getByTestId('manual-page');
    expect(page.tagName).toBe('SECTION');
    expect(screen.queryByRole('main')).not.toBeInTheDocument();

    const headings = screen.getAllByRole('heading');
    const h1s = headings.filter((el) => el.tagName === 'H1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent('用户手册');

    const h2s = screen.getAllByRole('heading', { level: 2 });
    expect(h2s.map((el) => el.textContent)).toEqual(CHAPTER_TITLES);
  });

  it('lists the 5 storage files with ASCII slug anchor', () => {
    render(<Manual />);
    const storage = document.getElementById('manual-storage');
    expect(storage).not.toBeNull();
    expect(within(storage as HTMLElement).getByRole('heading', { level: 2 })).toHaveTextContent(
      '数据存储',
    );
    const codeTexts = Array.from(storage!.querySelectorAll('code')).map((el) => el.textContent);
    for (const file of STORAGE_FILES) {
      expect(codeTexts).toContain(file);
    }
  });

  it('lists 7 complete CLI command texts and REPO_WATCH_HOME', () => {
    render(<Manual />);
    const cli = document.getElementById('manual-cli');
    expect(cli).not.toBeNull();
    const cliCodes = Array.from(cli!.querySelectorAll('code')).map((el) => el.textContent);
    for (const command of CLI_COMMANDS) {
      expect(cliCodes).toContain(command);
    }
    expect(cli!.textContent).toContain('--no-open');
    expect(cli!.textContent).toContain('REPO_WATCH_HOME');
  });

  it('documents the fixed test entry and ci aggregate command', () => {
    render(<Manual />);
    const testing = document.getElementById('manual-testing');
    expect(testing).not.toBeNull();
    expect(testing!.textContent).toContain('bash scripts/test.sh');
    expect(testing!.textContent).toContain('npm run ci');
    const quickstart = document.getElementById('manual-quickstart');
    expect(quickstart!.textContent).toContain('http://127.0.0.1:6500');
    expect(quickstart!.textContent).toContain('仓库管理');
  });

  it('explains how to fill local path and PAT step by step', () => {
    render(<Manual />);
    const quickstart = document.getElementById('manual-quickstart');
    expect(quickstart).not.toBeNull();
    const text = quickstart!.textContent ?? '';
    // 本地路径
    expect(text).toContain('本地路径怎么填');
    expect(text).toContain('绝对路径');
    expect(text).toContain('/Users/you/projects/my-repo');
    expect(text).toContain('注册本地仓库');
    expect(text).toContain('扫描父目录');
    // PAT
    expect(text).toContain('PAT 怎么填');
    expect(text).toContain('Personal access tokens (classic)');
    expect(text).toContain('repo');
    expect(text).toContain('Access Tokens');
    expect(text).toContain('read_api');
    expect(text).toContain('密码框');
    expect(text).toContain('保存凭据');
    expect(text).toContain('列出云端仓库');
    expect(text).toContain('添加选中仓库');
  });

  it('describes token storage as macOS keychain with 600 tokens.json fallback', () => {
    render(<Manual />);
    const security = document.getElementById('manual-security');
    const quickstart = document.getElementById('manual-quickstart');
    expect(security).not.toBeNull();
    expect(quickstart).not.toBeNull();
    for (const section of [security!, quickstart!]) {
      const text = section.textContent ?? '';
      expect(text).toContain('系统钥匙串（macOS）');
      expect(text).toContain('tokens.json');
      expect(text).toContain('兼容读取旧');
      expect(text).not.toContain('600 文件');
    }
  });
});
