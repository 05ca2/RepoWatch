# Repo Watch — Phase 12 阶段验收记录（全局搜索/命令面板 + Dashboard 可视化 + 通知中心 + 设置中心 + Toast/视觉打磨）

> 执行者：opencode（协调者）
> 时间：2026-12-30
> 审核：Phase 12 spec v2 连续 3 次 PASS（`docs/specs/repo-watch-phase-12.md`，278 行，sha256 `1cdd6fdf345aa312115d3e1fce9f3c76c8c5f85698fd14e0382655405e2830c0`）
> 代码：轨道 A（pi，4 文件聚合 sha256 `3342775a4ae7a9be472729cfc640e66ddc4f4ac45eafbe68fb27db1a00138770`）第 1 轮 FAIL 修复后连续 3 次 PASS；轨道 B（codebuddy，32 文件聚合 sha256 `2b793f33598a72dcf5dfebb90c4b3626b1a79c9d127385cc1c7b3b253636b916`）连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon pid 60966） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0：shared 7/7、backend 211/211、frontend 26 文件 177 用例、root 校验，lint/typecheck/build 全过 |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（未修改 e2e） |
| 4 | 轨道 A 后端契约 | ✅ `shared/src/api.ts` 新增 `SearchResponseSchema/SearchResponse`、`OverviewStatsSchema/OverviewStats`（复用 Repository/Task/Event schema，未改既有 schema）；`GET /api/search?q&limit` 与 `GET /api/stats/overview?days` 只读实现；修复默认 `createServer` 未回填 taskStore 导致 `/api/search` 500 的阻塞（`registerOverviewRoutes(app, services, taskStore)`）；新增 `shared/test/api.test.ts`（7 用例）、`backend/test/overviewSearch.test.ts`（10 用例，含默认 taskStore 200 回归、ghost repo 回退名进 top5、同名同 count 按 repoId 排序） |
| 5 | 轨道 B 前端功能 | ✅ `searchAll`/`getOverviewStats` 端点 + fakeTransport 动态实现；`CommandPalette`（顶栏按钮 + ⌘K/Ctrl+K、空查询仅导航/动作、250ms 防抖、丢弃过期响应、↑↓/Enter/Esc/焦点还原）；`OverviewCharts`（Dashboard 统计卡与列表间，7/30/90 切换、趋势柱/热力条/4 分类百分比/Top5、加载骨架/alert+重试，无「刷新」按钮）；`NotificationContext` + `NotificationBell`（Layout 内单条全局 SSE、cloud 与 task_run failed/timeout/skipped 通知、eventId 去重、最多 50、两个独立 localStorage key 容错、granted 桌面通知、徽标 99+、面板全部已读/清空/点击跳转/Esc）；`/settings` 四区块 + 侧边栏入口；`ToastProvider/useToast`（4000ms、最多 3 条、Tasks/Agents 成功提示）；视觉 token/global.css/卡片 hover/骨架/reduced-motion |
| 6 | 轨道 B 测试与边界 | ✅ 新增 5 测试文件共 26 用例（frontend 26 文件 177 用例，基线 21/151）；既有测试仅 `fakeTransport.ts`、`routing.test.tsx`（全局 SSE 1→2）、`manual.test.tsx`（增补）变更，`theme/settings/statCards/noRealNetwork/sidebar` 等原样通过；`SettingsContext` 4 字段与既有 storage、`SettingsPanel` 未改 |
| 7 | 文档同步 | ✅ `README.md` 补充命令面板/全局搜索、活动趋势、通知中心、`/settings`、Toast 与 `/api/search`、`/api/stats/overview`；`Manual.tsx` 保留 9 个 h2 逐字与顺序/锚点/单 h1/无 `<main>`/既有断言并新增 Phase 12 内容；`readme.test.ts`、`manual.test.tsx`、e2e 手册用例通过 |
| 8 | 改动边界 | ✅ 仅轨道 A 4 文件（`shared/src/api.ts`、`shared/test/api.test.ts`、`backend/src/http/server.ts`、`backend/test/overviewSearch.test.ts`）、轨道 B 32 文件（16 改 16 增，`frontend/**` 与 `README.md`）、`docs/specs/repo-watch-phase-12.md`、`docs/acceptance-phase-12.md`；`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 未改；零新依赖；版本保持 `1.0.0`；无 DB 表结构变更/迁移 |
| 9 | 真实 API 冒烟（重启 daemon pid 3445 后） | ✅ `GET /api/stats/overview` → 200：`days=30`、`daily.length=30`（`2026-12-01`…`2026-12-30`）、`totals={total:16,file:13,git:1,cloud:0,task:2}` 且四项和=total、`topRepos` 2 项（oscar 11、phase10b-smoke 5）；`?days=7` → `days=7,daily=7`；`?days=0` → 400 `VALIDATION_FAILED`；`GET /api/search?q=repository-control-app` → 200，`query` 回显且 `repos` 命中 `05ca2/repository-control-app` 及 remoteUrl；缺失 q / 空白 q → 400 `VALIDATION_FAILED`；`q=%25` → 200 空结果不 500 |
| 10 | 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`） | ✅ 概览：h1 仓库概览、统计卡 + 「活动趋势」（`trend-bar` 30、`heatmap-cell` 30、4 分类行 `文件13（81%）/Git1（6%）/云端0（0%）/任务2（13%）`、Top5 空态）、唯一「刷新」按钮、`toast-host`、通知铃铛与打开命令面板按钮、侧边栏「设置」链接；命令面板：点击打开自动聚焦输入框，输入 `repository` 后展示仓库 `05ca2/repository-control-app` 与事件结果，Esc 关闭并还原焦点到触发按钮；通知中心：点击打开面板显示「通知中心/全部已读/清空/暂无通知/通知设置」，Esc 关闭；`/settings`：h1 设置，四区块「外观与布局/通知/快捷键/关于与数据」，侧边栏 `aria-current=page`，切主题 light + 关闭任务失败通知后 `repo-watch-settings`/`repo-watch-notification-settings` 写入，刷新后主题与开关保持，权限显示「浏览器通知权限：已拒绝」，显示 `Repo Watch v1.0.0`、`~/.repository-control`、手册链接；`/manual`：9 个 h2 顺序不变且含命令面板/活动趋势/通知中心/设置中心内容；走查后已恢复主题 dark 与通知默认开关；无 `role=alert` 错误态 |
| 11 | 提交与运行态 | ✅ commit + `git push origin main`；daemon 重启于 6500（pid 3445，`--no-open`）；未升版本/未打新 tag/未发 Release（保持 v1.0.0） |

## 遗留说明（非阻塞，来自 codex 审核建议，留待后续维护）
- `Settings` 页 `Notification.requestPermission()` 已用 `Promise.resolve(...).finally` 刷新状态；后续可补 `.catch` 兜底个别环境异步拒绝。
- Dashboard 为兼容既有 `statCards.test`（归档仓库名不展示）在调用 `OverviewCharts` 时传入可选 `activeRepoIds` 仅展示活跃仓库 Top 5；直接渲染 `OverviewCharts` 不传该 prop 时展示接口返回的全部 topRepos。后续 spec 可显式写明该约定。

## 结论

Phase 12 验收通过。全局命令面板/搜索、Dashboard 活动趋势可视化、通知中心（站内 + 浏览器桌面通知）、`/settings` 设置中心、全局 Toast 与视觉/可访问性打磨均已按 spec v2 落地并通过全量测试、E2E、真实 API 与浏览器走查。
