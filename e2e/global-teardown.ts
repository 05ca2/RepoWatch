import fs from 'node:fs';

/** 清理本次 E2E 使用的临时 REPO_WATCH_HOME。 */
export default async function globalTeardown(): Promise<void> {
  const home = process.env.REPO_WATCH_E2E_HOME;
  if (!home) {
    return;
  }
  try {
    fs.rmSync(home, { recursive: true, force: true });
  } catch {
    // 清理失败不影响测试结果
  }
}
