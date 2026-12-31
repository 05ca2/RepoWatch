# Repo Watch — Phase 16 阶段验收记录（实时监测自动化 + 自动化开关/分布 + 3 分钟同步可调）

> 执行者：opencode（协调者）
> 时间：2026-12-31
> 审核：Phase 16 spec v2 连续 3 次 PASS（`docs/specs/repo-watch-phase-16.md`，349 行，sha256 `939eaaacab0bbf7da43028b39b5f6e160de05f4a2788d75eb5fd6ed9d456ff71`；v1 因 Settings 第 5 区块与 `settingsPage.test.tsx` 兼容性表述冲突被 FAIL，v2 明确该测试仅断言既有 4 个 h2 存在、不断言数量后通过）
> 代码：轨道 A（pi，14 文件聚合 sha256 `643b98054c801580661d8a23d4472f5067e15b14223bd97dad3c2cb2e1c3298f`）连续 3 次 PASS；轨道 B（codebuddy，17 文件聚合 sha256 `a7d4d71ea920d837375fc406d9f7293ddf06d26d6d56caf488d8914eaabb982a`）连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0：shared 18/18、backend 29 文件 249 用例（含新增 20 例）、frontend 33 文件 220 用例（基线 31/210）、root 校验，lint/typecheck/build 全过 |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（e2e 未修改） |
| 4 | Shared 契约（§3.1） | ✅ `shared/src/task.ts`：`TaskTypeSchema`、`WatchActionSchema`、`TaskRunTrigger` 增加 `watch`、`TaskSchema` 兼容扩展（`cron` max(100)、`type`/`watchPattern`/`watchActions` 可选）、`CreateTaskBodySchema` superRefine（schedule 必填 cron / watch 必填 watchPattern）、`UpdateTaskBodySchema` 增加 watch 字段、`SYNC_INTERVAL_OPTIONS`/`SyncIntervalMsSchema`/`DEFAULT_AUTOMATION_SETTINGS`/`AutomationSettingsSchema`/`UpdateAutomationSettingsBodySchema`；`shared/test/api.test.ts` 追加用例，shared 18/18 通过 |
| 5 | DB 与设置存储（§3.2） | ✅ `db.ts` 幂等迁移 `tasks` 新增 `type`/`watch_pattern`/`watch_actions`（旧行默认 schedule）与 `settings` 表；`AutomationSettingsStore` 默认 `{true,true,180000}`、容错回落、update 持久化；`sqlite3` 实测 tasks 新列存在、settings 表含 `automation` JSON |
| 6 | 实时监测引擎（§3.3/§3.4） | ✅ `watchPattern.ts` glob 匹配（`*`/`**`/`**/`/`?`、大小写敏感、整串锚定）；`TaskWatchEngine` 订阅 `EventStore.onEvent`、enabled 门控、仅 file add/modify/rename、repo/actions/pattern 匹配、30s task+path 冷却、仓库不可用 `recordSkipped(REPO_UNAVAILABLE)`、运行中静默跳过、否则 `startRun(task,'watch',{filePath})`；`TaskRunner` 支持 `{{file}}`/`{{fileName}}` 占位符与 watch 上下文；新增 `backend/test/watchAutomation.test.ts` 13 例全过 |
| 7 | 调度门控与同步速度（§3.5） | ✅ `TaskScheduler` `enabled` 门控（关闭不推进 nextRunAt/不产生运行/事件）；`CloudPoller` 默认间隔改 180000（3 分钟）、支持 `getIntervalMs` 与 `reschedule()`；daemon 接线 `AutomationSettingsStore`、`TaskWatchEngine`、scheduler 门控、cloud interval provider（保留测试注入 intervalMs 优先）与 `rescheduleCloudPollers`；新增 `backend/test/automationSettings.test.ts` 7 例全过；既有 `cloudPoller.test.ts`/`cloudDaemon.test.ts`/`taskScheduler.test.ts`/`taskApi.test.ts` 原样通过 |
| 8 | 任务 API 扩展（§3.6） | ✅ `GET /api/tasks?type=watch|schedule` 过滤；`POST /api/tasks` watch 创建（`type:'watch'`、`cron:''`、`nextRunAt:null`、默认 `watchActions:['add','modify']`）；`PATCH` watch 更新 pattern/actions、watch 传 cron → 400、schedule 传 watchPattern/watchActions → 400；既有 schedule 行为不变；watch 复用 `/run`、`/runs`、详情、取消、DELETE |
| 9 | 自动化设置 API（§3.6） | ✅ `GET /api/automation/settings` → 200 默认 `{true,true,180000}`；`PATCH` 无 Origin → 403 `FORBIDDEN`；非法 `syncIntervalMs:12345` → 400 `VALIDATION_FAILED`；合法 `{syncIntervalMs:60000}` → 200 且持久化；恢复 `{syncIntervalMs:180000}` → 200；`onAutomationSettingsChanged` 回调接线 |
| 10 | 前端自动化上下文与侧边栏（§3.7.1/§3.7.2） | ✅ `AutomationContext`（无 Provider 默认不发请求、GET/PATCH、失败保值、reload）；`Layout` 包裹 Provider；`Sidebar` 下半部分 `sidebar-automation-panel` 两个 `role=switch`（`sidebar-toggle-realtime`/`sidebar-toggle-scheduled`）与分布滑块（15–60 默认 35，`localStorage['repo-watch-sidebar-automation']` 持久化，不写入 `repo-watch-settings`，CSS 变量 `--sidebar-automation-ratio`），折叠态保留紧凑开关；既有 `sidebar.test.tsx` 原样通过 |
| 11 | 设置同步区块（§3.7.2） | ✅ `/settings` 第 5 区块「同步 / Sync」，`#page-settings-sync-interval` 选项 60000/180000/300000/600000 = 1/3（默认）/5/10 分钟，修改调用 `PATCH /api/automation/settings`；既有 4 区块不变、`settingsPage.test.tsx` 原样通过 |
| 12 | Tasks 两类自动化与 watch 表单（§3.7.3） | ✅ 「定时自动化 / 实时监测自动化」页签（`task-kind-schedule` 默认选中、`task-kind-watch`）；列表/统计/筛选按当前类型；watch 表单含任务类型、匹配模式、触发动作（add/modify/rename 默认 add+modify）、Prompt 与占位符提示，隐藏模板/Cron/预览，校验空 pattern/无动作；watch 卡片显示匹配/动作/类型；`TRIGGER_LABELS` 增加 `watch`（实时监测 / Watch）；新增 `frontend/test/watchAutomation.test.tsx`、`frontend/test/automationPanel.test.tsx`；frontend 33 文件 220 用例全过；既有测试文件未修改 |
| 13 | fakeTransport 与 i18n（§3.7.4/§3.7.5） | ✅ fakeTransport 支持 automation settings GET/PATCH（含 error 注入、校验、持久化）与 tasks type/watchPattern/watchActions（默认路由 200 默认设置，既有 routing/starPrompt 等通过）；i18n zh/en 新键对齐、英文无 CJK；`README.md`/`README.en.md`/`Manual.tsx`/`ManualEn.tsx` 同步（保留 `30s`/`5min` 字面，`readme.test.ts` 3/3、`manual.test.tsx`/`manualEn.test.tsx` 原样通过） |
| 14 | 真实 API 冒烟（重启 daemon pid 9572 后） | ✅ 自动化设置 GET/PATCH 全路径（默认/403/400/60000/180000）；注册临时本地仓库 → 创建 watch 任务 201（type watch、cron ''、nextRunAt null、watchActions 默认 add+modify）→ `GET /api/tasks?type=watch` 命中 → PATCH pattern/actions 生效 → watch 传 cron 400 → DELETE 204 → 归档临时仓库 204；`sqlite3` 确认 tasks 新列与 settings 表；正向 watch 触发（事件→自动运行/占位符/冷却/跳过）由 `watchAutomation.test.ts` 全量覆盖（真实冒烟避免派生真实智能体进程） |
| 15 | 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`） | ✅ `/automation/console`：h1 总控制台，页签 定时自动化（默认 aria-pressed=true）/ 实时监测自动化；切 watch 后新建任务表单显示 任务名称/目标仓库/智能体/任务类型/匹配模式/新增/修改/重命名/Prompt（默认 add+modify 勾选），模板/Cron 隐藏；侧边栏 `sidebar-automation-panel` 出现，两个 switch 默认 true，点击实时开关 → PATCH 后端 `realtimeAutomationEnabled:false` 且 UI 同步，再点恢复 true；分布滑块 35 → 50 → CSS 变量 `--sidebar-automation-ratio: 50%`、localStorage `{"ratio":50}`，刷新后保持 50，随后恢复 35；`/settings` 5 个 h2 含「同步」，`#page-settings-sync-interval` 默认 180000 选项 1/3（默认）/5/10 分钟，改 60000 → PATCH 生效并显示，恢复 180000；切 English 后 Settings 含 `Sync`/`Sync interval`、侧边栏 `Realtime Watch Automation`/`Scheduled Automation`/`Distribution`、Tasks 页签 `Scheduled Automation`/`Realtime Watch Automation`，Tasks 页无 CJK；切回中文并恢复浏览器到 `/`；首页 console 消息 0 |
| 16 | Release 更新 | ✅ `gh release edit v1.0.0` 追加中英双语 Phase 16 说明（实时监测自动化、任务模型/API、侧边栏开关/分布、3 分钟默认同步可调、文档）；保留既有 Release 内容；未升版本/未打新 tag |
| 17 | 改动边界 | ✅ 仓库内仅轨道 A 14 文件（`shared/src/task.ts`、`shared/test/api.test.ts` + 12 个 backend 文件）、轨道 B 17 文件（15 个 `frontend/**` 文件 + `README.md`/`README.en.md`）、`docs/specs/repo-watch-phase-16.md`、`docs/acceptance-phase-16.md`；`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 未改；零新依赖；版本保持 `1.0.0`；既有测试文件未改 |
| 18 | 提交与运行态 | ✅ commit + `git push origin main`；daemon 重启于 6500（pid 9572，`--no-open`）；版本保持 v1.0.0 |

## 说明
- 真实 API 冒烟使用临时本地仓库（已删除并归档）创建/修改/删除 watch 任务；未在真实运行库中触发智能体执行，正向 watch 触发语义由 `backend/test/watchAutomation.test.ts`（13 例）与 `automationSettings.test.ts`（7 例）覆盖。
- 浏览器英文模式走查中 `/settings` 的语言选择选项保留原生名称「简体中文」，属 Phase 14 既有约定，其余新 UI 文案均为英文。

## 结论

Phase 16 验收通过。实时监测自动化（watch 任务：glob 匹配 + 动作 + 占位符 + 自动运行/冷却/跳过）、侧边栏下半部分两类自动化开关与分布调节、云端轮询默认 3 分钟与设置页同步间隔可调均已按 spec v2 落地，并通过全量测试、E2E、真实 API 与浏览器走查。
