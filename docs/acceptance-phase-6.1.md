# Repo Watch — Phase 6.1 阶段验收记录（站内用户手册）

> 执行者：opencode（协调者）
> 时间：2026-12-26
> 审核：codex 已 3 连 PASS（代码）；本文档记录 opencode 阶段验收

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` OK | ✅ OK |
| 2 | 6500 端口无残留监听 | ✅ 空闲 |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 84 / frontend 74 / shared 3） |
| 4 | 手册内容在产物（9 个逐字标记） | ✅ 「用户手册」/「产品简介」/「环境要求」/「快速上手」/`repo-watch register`/`events.jsonl`/`repo-watch.pid`/`manual-cli`/`manual-storage` 均在 bundle |
| 5 | `/manual` 深链 | ✅ HTTP 200（SPA 回退正常；内容客户端渲染） |
| 6 | 边界核验 | ✅ 改动仅 frontend/ 8 文件；backend/shared/scripts 无改动（codex 已核）；零新依赖 |

## 说明
- 手册内容为客户端渲染，`curl /manual` 返回的是 SPA 外壳，9 章标记已在 JS bundle 中核验。
- 视觉细节（暗色主题、侧边栏高亮、锚点跳转）建议用户浏览器实看。
- 验收后 daemon 已停、端口已释放。

## 结论
Phase 6.1 验收通过。按 AGENTS.md 运行控制：**停止开发，等待用户进一步指令**（Phase 7/8/9 不启动）。
