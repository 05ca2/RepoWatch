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
  'tokens.json',
  'repo-watch.pid',
  'mirrors/',
  'task-logs/',
];

const AGENT_IDS = [
  'pi',
  'codebuddy',
  'codex',
  'claude',
  'opencode',
  'gemini',
  'cursor-agent',
  'goose',
  'grok',
  'qoder',
  'aider',
  'trae',
  'zcode',
  'copilot',
  'kimi',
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

  it('lists the 8 storage files/directories with ASCII slug anchor', () => {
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
    expect(testing!.textContent).toContain('cd e2e && npx playwright test');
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

  it('documents all 15 whitelisted agents, agent panel and Qoder replacing Qwen', () => {
    render(<Manual />);
    const features = document.getElementById('manual-features');
    expect(features).not.toBeNull();
    const text = features!.textContent ?? '';
    const codes = Array.from(features!.querySelectorAll('code')).map((el) => el.textContent);
    for (const id of AGENT_IDS) {
      expect(codes).toContain(id);
    }
    expect(AGENT_IDS).toHaveLength(15);
    expect(text).toContain('智能体面板');
    expect(text).toContain('traecli');
    expect(text).toContain('Qoder 替换');
    expect(text).toContain('422 AGENT_NOT_FOUND');
    expect(text).toContain('只探测不执行');
    expect(AGENT_IDS).not.toContain('qwen');
  });

  it('documents web pages, console, catalog filters/sorting, theme and Star hint', () => {
    render(<Manual />);
    const intro = document.getElementById('manual-intro');
    const features = document.getElementById('manual-features');
    const quickstart = document.getElementById('manual-quickstart');
    const text = `${intro!.textContent} ${features!.textContent} ${quickstart!.textContent}`;
    expect(text).toContain('总控制台');
    expect(text).toContain('/automation/console');
    expect(text).toContain('/automation/agents');
    expect(text).toContain('仓库目录');
    expect(text).toContain('活跃仓库置顶');
    expect(text).toContain('首字母顺序');
    expect(text).toContain('时间倒序');
    expect(text).toContain('只显示匹配项');
    expect(text).toContain('每日 AI 资讯');
    expect(text).toContain('chore(task):');
    expect(text).toContain('409 TASK_RUNNING');
    expect(text).toContain('410 TASK_ARCHIVED');
    expect(text).toContain('主题');
    expect(text).toContain('Star');
    expect(text).toContain('3 天后重现');
    expect(document.getElementById('manual-storage')!.textContent).toContain('mirrors/');
    expect(document.getElementById('manual-storage')!.textContent).toContain('task-logs/');
    expect(features!.textContent).toContain('立即同步');
  });

  it('documents Webhook endpoints and automation security constraints', () => {
    render(<Manual />);
    const features = document.getElementById('manual-features');
    const security = document.getElementById('manual-security');
    expect(features!.textContent).toContain('POST /api/webhooks/github');
    expect(features!.textContent).toContain('POST /api/webhooks/gitlab');
    expect(features!.textContent).toContain('HMAC-SHA256');
    expect(features!.textContent).toContain('ping');
    expect(security!.textContent).toContain('shell: false');
    expect(security!.textContent).toContain('--flag=<prompt>');
    expect(security!.textContent).toContain('HMAC-SHA256 签名');
  });

  it('documents command palette, overview charts, notification center and settings', () => {
    render(<Manual />);
    const features = document.getElementById('manual-features');
    const quickstart = document.getElementById('manual-quickstart');
    const text = `${features!.textContent} ${quickstart!.textContent}`;
    expect(text).toContain('命令面板');
    expect(text).toContain('⌘K / Ctrl+K');
    expect(text).toContain('GET /api/search?q=&limit=5');
    expect(text).toContain('活动趋势');
    expect(text).toContain('GET /api/stats/overview?days=30');
    expect(text).toContain('活跃仓库 Top 5');
    expect(text).toContain('通知中心');
    expect(text).toContain('浏览器桌面通知');
    expect(text).toContain('/settings');
    expect(text).toContain('Toast 轻提示');
  });

  it('documents Phase 13 run detail page, cancel run and webhook delivery history', () => {
    render(<Manual />);
    const features = document.getElementById('manual-features');
    const quickstart = document.getElementById('manual-quickstart');
    const text = `${features!.textContent} ${quickstart!.textContent}`;
    // 运行详情页与取消运行
    expect(text).toContain('运行详情页');
    expect(text).toContain('/automation/console/runs/:taskId/:runId');
    expect(text).toContain('GET /api/tasks/:id/runs/:runId');
    expect(text).toContain('POST /api/tasks/:id/runs/:runId/cancel');
    expect(text).toContain('取消运行');
    expect(text).toContain('CANCELLED_BY_USER');
    expect(text).toContain('200,000 字符');
    expect(text).toContain('复制日志');
    // Webhook 投递历史
    expect(text).toContain('投递历史');
    expect(text).toContain('GET /api/webhook/deliveries?limit=20');
    expect(text).toContain('DELETE /api/webhook/deliveries');
    expect(text).toContain('webhook_deliveries');
    expect(text).toContain('已接收');
    expect(text).toContain('签名无效');
    expect(text).toContain('密钥未配置');
    expect(text).toContain('不保存请求体');
  });
});
