# Repo Watch — Phase 13 阶段验收记录（任务运行详情/取消运行 + Webhook 投递历史）

> 执行者：opencode（协调者）
> 时间：2026-12-30
> 审核：Phase 13 spec v1 连续 3 次 PASS（`docs/specs/repo-watch-phase-13.md`，298 行，sha256 `299edc6dfd34ac0b92691a99b5bcfb122de76e46799fe27a5dea91cf39ea8d08`）
> 代码：轨道 A（pi，11 文件聚合 sha256 `6195eb4d63b5804d2c58aaaa560d00c4c6d3f53640899eb585b1c6117d6f3ba7`）连续 3 次 PASS；轨道 B（codebuddy，15 文件聚合 sha256 `2ab986c87189a84a6c0999244093c790e6e234324077f303dfea0b18037e7b9b`）连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon pid 3445） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0：shared 13/13、backend 27 文件 229 用例、frontend 28 文件 194 用例、root 校验，lint/typecheck/build 全过 |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（未修改 e2e） |
| 4 | 轨道 A 后端契约 | ✅ `shared/src/task.ts` 追加 `TaskRunDetailSchema/TaskRunDetail`、`CancelRunResponseSchema/CancelRunResponse`；`shared/src/api.ts` 追加 `WebhookDeliveryPlatform/Outcome/Schema/ListSchema` 及类型（仅追加，既有 schema 不变）；`taskStore.readLogDetail`（800,000 字节有界读、UTF-8 边界、末尾 200,000 字符、`logTruncated`）；`taskRunner.cancelRun`（SIGTERM→SIGKILL 升级 + finalize failed/`CANCELLED_BY_USER` + 孤儿 running 行收敛 + `task_run` 事件）；`db.ts` 幂等新增 `webhook_deliveries` 表与索引（保留最新 200 条）；`webhookDeliveryStore.ts` record/list/clear；`webhook.ts` 每次入站恰好记录一条（6 种 outcome 精确映射，仅存摘要，不存 payload/headers/签名/密钥，best-effort 不影响响应）；`server.ts` 新增 `GET /api/tasks/:id/runs/:runId`、`POST /api/tasks/:id/runs/:runId/cancel`、`GET/DELETE /api/webhook/deliveries` |
| 5 | 轨道 A 测试与边界 | ✅ 新增 `backend/test/taskRunDetail.test.ts`（6 例）、`backend/test/webhookDeliveries.test.ts`（12 例）、`shared/test/api.test.ts` 追加用例（shared 13/13）；既有 `webhook.test.ts`/`taskApi.test.ts`/`taskScheduler.test.ts` 未改且全过；未改 frontend/README/scripts/test.sh/e2e/依赖/版本 |
| 6 | 轨道 B 前端功能 | ✅ `endpoints.ts` 新增 `getTaskRunDetail`/`cancelTaskRun`/`getWebhookDeliveries`/`clearWebhookDeliveries`（类型从 `../types` re-export，无重复定义）；`RunDetail.tsx` + 样式（路由 `/automation/console/runs/:taskId/:runId`、加载/错误+重试/成功态、状态徽标、触发/起止/耗时/退出码/提交/任务ID/运行ID/错误、日志 pre + 截断提示 + 复制成功/失败 + 刷新、仅 running 显示取消运行→POST→重取+toast 已取消运行）；`Tasks.tsx` 运行项新增「查看详情」Link（保留既有运行信息/查看日志/testid）；`ReposManage.tsx` Webhook 区新增「投递历史」子区块（挂载 limit=20、刷新、清空 DELETE+本地清空+toast、加载/空态「暂无投递记录」/错误 alert、6 种中文 outcome/平台/事件/摘要/仓库链接，不显示 payload/签名/密钥）；`fakeTransport.ts` 扩展新路由与注入选项 |
| 7 | 轨道 B 测试与边界 | ✅ 新增 `frontend/test/runDetail.test.tsx`、`frontend/test/webhookDeliveries.test.tsx`；`routing.test.tsx`/`manual.test.tsx` 仅追加用例；既有 `tasks.test.tsx`/`webhook.test.tsx`/`reposManage.test.tsx`/`theme`/`settings`/`statCards`/`noRealNetwork` 等原样通过（frontend 28 文件 194 用例，基线 26/177）；未改 backend/shared/scripts/test.sh/e2e/依赖/版本 |
| 8 | 文档同步 | ✅ `README.md` 补充运行详情页/取消运行/投递历史/新端点与敏感数据边界；`Manual.tsx` 保留 9 个 h2 逐字与顺序/锚点/单 h1/无 `<main>`/既有断言并新增 Phase 13 内容；`readme.test.ts`、`manual.test.tsx`、e2e 手册用例通过 |
| 9 | 改动边界 | ✅ 仅轨道 A 11 文件（`shared/src/task.ts`、`shared/src/api.ts`、`shared/test/api.test.ts`、`backend/src/tasks/taskStore.ts`、`backend/src/tasks/taskRunner.ts`、`backend/src/store/db.ts`、`backend/src/cloud/webhookDeliveryStore.ts`、`backend/src/cloud/webhook.ts`、`backend/src/http/server.ts`、`backend/test/taskRunDetail.test.ts`、`backend/test/webhookDeliveries.test.ts`）、轨道 B 15 文件（`frontend/**` 14 文件 + `README.md`）、`docs/specs/repo-watch-phase-13.md`、`docs/acceptance-phase-13.md`；`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 未改；零新依赖；版本保持 `1.0.0`；既有表结构不变，仅新增 `webhook_deliveries` 表（幂等 `CREATE TABLE IF NOT EXISTS`） |
| 10 | 真实 API 冒烟（重启 daemon pid 30499 后） | ✅ `GET /api/tasks/<uuid>/runs/<uuid>` → 404 `TASK_NOT_FOUND`；`POST /api/tasks/<uuid>/runs/<uuid>/cancel` 无 Origin → 403 `FORBIDDEN`，带 Origin → 404 `TASK_NOT_FOUND`；`POST /api/webhooks/github`（body `{}`、`x-hub-signature-256: sha256=000…`、`x-github-event: push`、`x-github-delivery: smoke-13`）→ 401 `WEBHOOK_SIGNATURE_INVALID`；`GET /api/webhook/deliveries?limit=5` → 200 `{total:1, items:[{platform:'github', deliveryId:'smoke-13', eventType:'push', outcome:'invalid_signature', statusCode:401, repoId:null, eventId:null, summary:'签名或令牌校验失败'}]}`；`?limit=0` / `?platform=foo` → 400 `VALIDATION_FAILED`；`DELETE /api/webhook/deliveries` 无 Origin → 403，带 Origin → 204（body 0 字节），随后 `GET` → 200 `{items:[],total:0}` |
| 11 | 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`） | ✅ `/manage`：h1 仓库管理，Webhook 区含「投递历史」子区块空态「暂无投递记录」，触发无效 webhook（smoke-browser-13）后点「刷新投递历史」显示 1 条（`data-outcome=invalid_signature`，GitHub / 签名无效 / push / 签名或令牌校验失败），点「清空投递历史」后恢复空态；`/automation/console`：h1 总控制台、无 alert；`/automation/console/runs/<uuid>/<uuid>`：h1 运行详情、`data-testid=run-detail-load-error`（「自动化任务不存在」）、「重试」按钮、「返回总控制台」链接 href=/automation/console、侧边栏「总控制台」`aria-current=page`；`/manual`：9 个 h2 顺序不变（产品简介/环境要求/安装与构建/CLI 命令/数据存储/功能说明/安全说明/测试说明/快速上手）且含「运行详情」「取消运行」「投递历史」「webhook_deliveries」；5 个页面 console 消息均为 0；走查后已恢复页面到 `/`；`/manage` 仅既有 `cloud-error`「先添加凭据」提示（云端凭据未配置的既有行为，非 Phase 13 新增） |
| 12 | 提交与运行态 | ✅ commit `adf41ac` + `git push origin main`；daemon 重启于 6500（pid 30499，`--no-open`）；版本保持 v1.0.0（未升版本/未打新 tag）；**2026-12-31 按用户新指令更新 Release**：`gh release edit v1.0.0` 补充 Phase 12 与 Phase 13 增量更新说明（README 与站内用户手册此前已随各阶段同步）；规则已写入 `AGENTS.md` 运行控制段 |

## 说明
- 审核期间模型通道（relaydock-vip / Sensenova 等）多次出现临时限流，codex 与 codebuddy 经切换可用模型通道后完成审核与开发；最终交付物与哈希均已按原定 spec 核对一致，不影响验收结论。
- 正向运行详情/取消运行/日志截断与 6 种投递结果由后端 `taskRunDetail.test.ts`、`webhookDeliveries.test.ts` 全量测试覆盖（当前运行库中无任务记录，真实 API 冒烟聚焦负向/错误路径与投递记录查询/清空）。

## 结论

Phase 13 验收通过。任务运行详情页与取消运行、Webhook 投递历史（存储/查询/清空 API 与仓库管理页展示）均已按 spec v1 落地并通过全量测试、E2E、真实 API 与浏览器走查。
