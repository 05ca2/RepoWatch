import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

// 每次运行使用独立的临时 REPO_WATCH_HOME，避免污染真实数据目录；由 globalTeardown 清理。
const e2eHome = path.join(os.tmpdir(), `repo-watch-e2e-home-${process.pid}-${Date.now()}`);
process.env.REPO_WATCH_E2E_HOME = e2eHome;

const repoRoot = path.resolve(__dirname, '..');

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: 'http://127.0.0.1:6500',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node backend/dist/cli.js start --no-open',
    cwd: repoRoot,
    url: 'http://127.0.0.1:6500/api/status',
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      ...process.env,
      REPO_WATCH_HOME: e2eHome,
    },
  },
});
