# Repo Watch — Phase 10c 阶段验收记录（自动化导航重构：总控制台 + 智能体面板 + 归档；仓库目录）

> 执行者：opencode（协调者）
> 时间：2026-12-29
> 审核：Phase 10c spec v1 连续 3 次 PASS；轨道 A（pi，shared/backend）连续 3 次 PASS（聚合 sha256 `873940c4…60fca`）；轨道 B（codebuddy，frontend）第 1 轮 FAIL 修复后连续 3 次 PASS（聚合 sha256 `2d130ba5…f8048`）

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲（停 daemon pid 98712） | ✅ 验收前已停；验收后以新构建重启服务（pid 88864） |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK` |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 新增 dbMigration 等，任务域 58/58；frontend 21 文件 142 用例；shared 构建通过） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 旧库幂等迁移（真实用户库） | ✅ 启动前 `~/.repository-control/events.db` 的 `tasks` 表无 `archived` 列；新 daemon 启动后 `PRAGMA table_info('tasks')` 出现 `archived`，`GET /api/tasks` 正常返回（原任务保持 `archived=false`），旧数据未丢 |
| 6 | 智能体探测与创建约束 | ✅ `GET /api/tasks/agents` 返回 5 项含 `binary/path/available`：pi/codebuddy/codex/opencode 为本机绝对路径且 available=true，claude path=null/available=false；对有效仓库 `POST /api/tasks` 指定 claude → `422 AGENT_NOT_FOUND` |
| 7 | 归档链路（真实 API） | ✅ 注册本地临时 git 仓库 → 创建任务（pi，available）返回 `archived:false`、nextRunAt 非空 → `PATCH {archived:true}` 返回 `archived:true`、`nextRunAt:null` → `POST /api/tasks/:id/run` 返回 `410 TASK_ARCHIVED` → `PATCH {archived:false}` 返回 `archived:false` 且重算 nextRunAt 非空 → `GET /api/tasks` 含 archived 字段；冒烟任务已 DELETE 204、临时仓库已归档 |
| 8 | 页面路由（HTTP + 真实浏览器） | ✅ `/automation/console`、`/automation/agents`、`/repos`、`/tasks`、既有 `/repos/:id` 均 HTTP 200；浏览器访问 `/tasks` 客户端重定向至 `/automation/console` |
| 9 | 侧边栏导航（浏览器实测） | ✅ 主导航含独立「仓库目录」链接；「自动化」分组 aria-expanded=true 且展开显示「总控制台」「智能体面板」；点击组头收起后子链接隐藏，再点展开 |
| 10 | 总控制台（浏览器实测） | ✅ h1「总控制台」；三态统计 `已激活 0 / 未激活 0 / 已归档 0`；筛选按钮 全部（0）/已激活（0）/未激活（0）/已归档（0） |
| 11 | 智能体面板（浏览器实测） | ✅ h1「智能体面板」；摘要「已检测到 4 / 5」；claude 卡片 data-available=false 显示「未检测到」；pi 卡片显示可执行文件 pi 与绝对路径 `/Users/oscar/.nvm/versions/node/v26.15.1/bin/pi` |
| 12 | 仓库目录（浏览器实测） | ✅ h1「仓库目录」；列出全部 7 个仓库（含已归档，显示类型/运行状态/已归档徽标/路径/上次同步时间）；点击名称链接进入 `/repos/<id>` 详情页 |
| 13 | 单测覆盖 | ✅ 后端：旧库迁移（旧表结构→加列幂等/旧行 archived=false/可更新）、归档/取消归档/运行中归档 409/归档 run 410、PATH 置空 agent 422 与探测（绝对路径/可执行/目录排除）、scheduler 跳过归档；前端：Sidebar 分组/折叠态/自动展开、总控制台三态/筛选/归档/取消归档/agent 缺失禁用/新建下拉仅可用/模板回退/无可用提示/编辑旧不可用 agent 保留、Agents 页、RepoCatalog 页、路由重定向；既有 10b 用例保留且全过 |
| 14 | 构建与边界 | ✅ build/typecheck/lint 全过；`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 未动；前端类型单一来源 shared 无重复定义 |

## 真实冒烟摘要

- **旧库迁移**：复用用户已有 `~/.repository-control/events.db` 启动新版 daemon，自动通过 `PRAGMA table_info(tasks)` 检测缺列并 `ALTER TABLE tasks ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`，启动日志正常、任务 API 可用。
- **智能体探测**：`/api/tasks/agents` 输出真实 PATH 检测结果（4 个已安装含绝对路径，claude 未安装 path=null）；创建任务时使用未安装 agent 被 422 拒绝。
- **归档生命周期**：创建任务 → 归档（nextRunAt 清空）→ 手动运行返回 410 TASK_ARCHIVED → 取消归档（nextRunAt 重算）→ 删除任务，全部符合契约。
- **浏览器走查**（Playwright Chromium）：侧边栏分组展开/收起、总控制台统计与筛选、智能体面板 5 卡片与状态、仓库目录全部仓库列表与点击进入详情、`/tasks` 重定向均正常。
- 冒烟创建的临时任务已删除，临时仓库已归档；无残留活动任务。

## 结论

Phase 10c 验收通过。Repo Watch 现已具备：侧边栏「自动化」可展开分组（总控制台 + 智能体面板）、总控制台三态统计/筛选与任务归档/取消归档、基于 PATH 检测的智能体面板与创建时仅可选已安装 agent、独立侧边栏「仓库目录」页面（全部仓库与状态、可进入详情）；旧数据库与既有任务完全兼容。
