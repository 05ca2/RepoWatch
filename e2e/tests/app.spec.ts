import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

const tempDirs: string[] = [];

function makeTempRepoDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `repo-watch-e2e-${prefix}-`));
  tempDirs.push(dir);
  return dir;
}

test.afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('1. App 加载：Dashboard 渲染统计卡片', async ({ page }) => {
  await page.goto('/');
  for (const testId of ['stat-total', 'stat-today', 'stat-file', 'stat-git', 'stat-cloud', 'stat-repos']) {
    await expect(page.getByTestId(testId)).toBeVisible();
  }
  await expect(page.getByTestId('stat-total')).toContainText('0');
});

test('2. 本地仓库注册（非 git 目录）', async ({ page }) => {
  const repoDir = makeTempRepoDir('register');
  const repoName = path.basename(repoDir);
  await page.goto('/manage');
  await page.getByLabel('本地路径').fill(repoDir);
  await page.getByRole('button', { name: '注册本地仓库' }).click();
  const registered = page.locator('section[aria-label="已注册仓库"]');
  await expect(registered.getByText(repoName, { exact: true })).toBeVisible();
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
});

test('3. 主题切换持久化', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '打开设置' }).click();
  await page.getByLabel('主题').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('4. 用户手册 9 个 h2', async ({ page }) => {
  await page.goto('/manual');
  const headings = page.locator('[data-testid="manual-page"] h2');
  await expect(headings).toHaveCount(9);
  expect(await headings.allTextContents()).toEqual(CHAPTER_TITLES);
});

test('5. 事件流：注册仓库 → 写文件 → SSE 出现事件', async ({ page }) => {
  const repoDir = makeTempRepoDir('events');
  const repoName = path.basename(repoDir);
  await page.goto('/manage');
  await page.getByLabel('本地路径').fill(repoDir);
  await page.getByRole('button', { name: '注册本地仓库' }).click();
  await expect(
    page.locator('section[aria-label="已注册仓库"]').getByText(repoName, { exact: true }),
  ).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: repoName }).click();
  await expect(page).toHaveURL(/\/repos\/[^/]+$/);
  // 先等 SSE 连接建立，再写文件触发事件
  await expect(page.getByTestId('stream-state')).toHaveText('实时连接正常');

  const fileName = 'live-event-demo.txt';
  fs.writeFileSync(path.join(repoDir, fileName), 'hello repo watch\n');
  const eventCard = page.locator('[data-testid^="event-"]').filter({ hasText: fileName });
  await expect.poll(async () => eventCard.count(), { timeout: 10_000 }).toBeGreaterThan(0);
});

test('6. 文件预览高亮：.ts 出现 hljs-keyword span', async ({ page }) => {
  const repoDir = makeTempRepoDir('preview');
  const repoName = path.basename(repoDir);
  fs.writeFileSync(path.join(repoDir, 'sample.ts'), 'export const answer: number = 42;\n');
  await page.goto('/manage');
  await page.getByLabel('本地路径').fill(repoDir);
  await page.getByRole('button', { name: '注册本地仓库' }).click();
  await expect(
    page.locator('section[aria-label="已注册仓库"]').getByText(repoName, { exact: true }),
  ).toBeVisible();

  await page.goto('/');
  await page.getByRole('link', { name: repoName }).click();
  await page.getByTestId('file-sample.ts').click();
  await expect(page.getByTestId('file-preview-text').locator('.hljs-keyword').first()).toBeVisible();
});
