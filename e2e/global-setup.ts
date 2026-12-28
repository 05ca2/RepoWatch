import fs from 'node:fs';
import path from 'node:path';

/** 前置条件：仓库根目录已执行 npm run build，backend/dist/cli.js 与 frontend/dist/index.html 必须存在。 */
export default async function globalSetup(): Promise<void> {
  const repoRoot = path.resolve(__dirname, '..');
  for (const rel of ['backend/dist/cli.js', 'frontend/dist/index.html']) {
    if (!fs.existsSync(path.join(repoRoot, rel))) {
      throw new Error(`缺少构建产物 ${rel}，请先在仓库根目录执行 npm run build`);
    }
  }
}
