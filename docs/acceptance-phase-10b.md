# Repo Watch — Phase 10b 阶段验收记录（自动化任务：调度器 + 白名单 CLI 智能体）

> 执行者：opencode（协调者）
> 时间：2026-12-29
> 审核：Phase 10b spec v2 连续 3 次 PASS；轨道 A（pi，shared/backend）连续 3 次 PASS（聚合 sha256 `0cac4af1…`）；轨道 B（codebuddy，frontend）连续 3 次 PASS（聚合 sha256 `b290b5e5…`）

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲（停 daemon pid 55829） | ✅ 验收前已停；验收后重启服务供查看 |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK` |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 含新增 cron/taskScheduler/taskApi 45 用例、frontend 19 文件 119 用例、shared） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 模板/agents/cron 预览 API | ✅ `GET /api/tasks/templates` 返回 ai-news；`GET /api/tasks/agents` 5 项（claude available=false）；`GET /api/tasks/cron/preview?cron=0 8 * * *` 返回 3 个本地 08:00 对应 `00:00Z` |
| 6 | 真实任务执行（简单确定性） | ✅ 注册本地临时 git 仓库 `phase10b-smoke`；创建任务 `smoke-task`（agent=opencode）→ 手动运行 → run `success`、exitCode 0、`commitHash=b31156f…`；`smoke-task.txt` 创建并自动提交 `chore(task): smoke-task — 2026-12-29 19:57` |
| 7 | 真实 AI 资讯模板执行 | ✅ 创建 `ai-news-smoke`（templateId=ai-news，agent=opencode）→ 手动运行 → run `success`（约 50s，日志可见 Web Search）→ 目标仓库出现 `news/2026-12-29.md`（含真实 AI 资讯条目），自动提交 `chore(task): ai-news-smoke — 2026-12-29 19:58`；占位符 `{{date}}` 正确替换为 `2026-12-29` |
| 8 | 事件流 | ✅ `GET /api/repos/:id/events?category=task` 返回 `category=task, action=task_run, source=task-scheduler, detail.status=success, commitHash` 事件 |
| 9 | 页面 | ✅ `/tasks` 返回 HTTP 200；侧边栏「自动化任务」入口上线 |
| 10 | 失败/生命周期链路 | ✅ 由单测覆盖（spawn ENOENT/AGENT_NOT_FOUND、非0退出 failed、COMMIT_FAILED、超时 SIGTERM→SIGKILL、重叠 skipped、delete-while-running、stop 等待收尾、重启恢复 DAEMON_RESTARTED） |
| 11 | 构建与边界 | ✅ build/typecheck/lint 全过；`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 未动 |

## 真实冒烟摘要

- 本地临时 git 仓库注册 → 任务创建（cron `0 8 * * *`，nextRunAt 正确）→ 手动运行 → 日志可读（logTail）→ `git add -A && git commit` 自动提交（commit message `chore(task): <name> — <YYYY-MM-DD HH:mm>`，`commitHash` 与 `git rev-parse HEAD` 一致）。
- 内置 AI 资讯模板提示词 `{{date}}` 替换为运行当天本地日期，智能体自行联网搜索并写入 `news/YYYY-MM-DD.md`，随后自动提交。
- 冒烟创建的两个任务已删除、临时仓库已归档，事件/日志保留。

## 结论

Phase 10b 验收通过。Repo Watch 具备内置 cron 调度器、白名单本地 CLI 智能体执行（超时/跳过/自动 commit/事件记录）与「自动化任务」Web 页面（任务 CRUD、预设与下次执行预览、模板、立即运行、运行记录、「任务」事件分类）。
