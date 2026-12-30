# Repo Watch — Phase 13 Spec v1：任务运行详情/取消运行 + Webhook 投递历史

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch）
> 基线：v1.0.0 + Phase 12（commit `05a5125`）
> 轨道 A（pi）：`shared/src/task.ts`、`shared/src/api.ts`、`backend/src/**`、后端/shared 测试
> 轨道 B（codebuddy）：`frontend/**`、`README.md`
> 验收：opencode（固定 `scripts/test.sh` + e2e + 真实 API + 浏览器走查 + `docs/acceptance-phase-13.md`）

---

## 1. 背景与目标

Phase 12 已补齐全局搜索/可视化/通知/设置。本阶段解决两个日常运维短板：

1. **任务运行详情与取消运行**：现有总控制台仅内联展示最近运行与 2000 字符 `logTail`，无法查看单次运行的完整日志（末尾 200,000 字符）、耗时/触发/错误的集中详情，也无法手动取消卡住的运行中任务。新增单次运行详情端点、取消运行端点与 `/automation/console/runs/:taskId/:runId` 运行详情页；任务运行记录增加「查看详情」入口，既有内联展示与「查看日志」保持不变。
2. **Webhook 投递历史**：现有 Webhook 仅能查看 URL 与轮换密钥，无法知道哪些投递到达、是否验签失败/未匹配仓库/被忽略。新增 `webhook_deliveries` 表记录每次入站投递的结果摘要（绝不保存原始请求体/请求头/签名/密钥），提供查询与清空 API，并在「仓库管理 → Webhook」展示最近投递历史与清空操作。

不改变既有监控、任务调度/TaskRunner 成功与失败语义、Webhook 验签/入库语义、事件模型、归档/镜像、通知偏好、版本号（保持 `1.0.0`）。不新增依赖，不修改 `scripts/test.sh` 与 `e2e/**`。

---

## 2. 交付物与边界

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/task.ts                              # 新增 TaskRunDetailSchema/CancelRunResponseSchema 及类型
shared/src/api.ts                               # 新增 WebhookDelivery* schema 及类型
shared/test/api.test.ts                         # 追加新 schema 合法/非法样本用例（保留既有用例）
backend/src/tasks/taskStore.ts                  # 新增 readLogDetail(logPath)（末尾 200,000 字符 + 截断标记）
backend/src/tasks/taskRunner.ts                 # 新增 cancelRun(task, runId)：终止进程组并 finalize 为 failed/CANCELLED_BY_USER；孤儿 running 行同样收敛
backend/src/store/db.ts                         # CREATE TABLE IF NOT EXISTS webhook_deliveries + 索引（不改既有表结构/列）
backend/src/cloud/webhookDeliveryStore.ts       # 新增：插入（保留最新 200 条）/查询（过滤+limit+total）/清空
backend/src/cloud/webhook.ts                    # 每次入站记录投递结果（best-effort，不影响响应）；ingest 返回结果信息
backend/src/http/server.ts                      # 新增运行详情/取消/投递历史 GET+DELETE 路由；构造并传入 WebhookDeliveryStore
backend/test/taskRunDetail.test.ts              # 新增
backend/test/webhookDeliveries.test.ts          # 新增
```
- **禁止**：改 `frontend/**`、`README.md`、`frontend/src/**`、`scripts/test.sh`、`e2e/**`、`package.json` 依赖与版本；改既有 `webhook.test.ts`/`taskApi.test.ts` 等既有测试（新增测试文件不受限；`shared/test/api.test.ts` 仅可追加用例）；改既有表结构/迁移既有表；改 Webhook 验签逻辑、响应码/响应体语义、入库语义；改任务成功/失败/超时/跳过判定与提交逻辑；新增依赖。

### 轨道 B（codebuddy，`frontend/` + 文档）
```
frontend/src/api/endpoints.ts                    # getTaskRunDetail / cancelTaskRun / getWebhookDeliveries / clearWebhookDeliveries
frontend/src/pages/RunDetail.tsx + 样式（复用或新增 styles/runDetail.module.css）
frontend/src/pages/Tasks.tsx                     # 运行记录项新增「查看详情」Link（保留既有 details/查看日志/testid）
frontend/src/App.tsx                             # 新增路由 /automation/console/runs/:taskId/:runId
frontend/src/pages/ReposManage.tsx + 样式     # Webhook 区块新增投递历史子区块
frontend/test/fakeTransport.ts                   # 支持运行详情/取消运行/投递历史 GET+DELETE
frontend/test/runDetail.test.tsx                 # 新增
frontend/test/webhookDeliveries.test.tsx         # 新增
frontend/test/routing.test.tsx                   # 仅追加运行详情路由用例（既有用例与断言不变）
frontend/test/manual.test.tsx                    # 仅追加 Phase 13 内容断言（既有断言全部保留）
frontend/src/pages/Manual.tsx、README.md         # 文档同步（9 个 h2 逐字/顺序/锚点/单 h1/无 main 不变）
```
- **禁止**：改 `backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 依赖与版本、`frontend/src/types/index.ts` 重复定义 shared 新类型（直接依赖 `@repo-watch/shared` 的 re-export）；改 `tasks.test.tsx`、`webhook.test.tsx`、`reposManage.test.tsx` 及其他既有测试（仅 `fakeTransport.ts`、`routing.test.tsx`、`manual.test.tsx` 可按上表变更）。
- 两轨文件零重叠。轨道 A 先落 `shared/src/task.ts` 与 `shared/src/api.ts` 并执行 `cd shared && npm run build` 生成 `shared/dist/index.d.ts`；轨道 B 若并行初期看不到新类型，先实现不依赖新类型的页面/样式/测试骨架，待 shared 构建后接入端点与 fakeTransport。

---

## 3. 契约（唯一事实来源）

### 3.1 Shared 类型

#### 3.1.1 `shared/src/task.ts`（追加，不改既有 schema）
```ts
export const TaskRunDetailSchema = TaskRunSchema.extend({
  taskName: z.string().min(1),
  log: z.string(),
  logTruncated: z.boolean(),
});
export type TaskRunDetail = z.infer<typeof TaskRunDetailSchema>;

export const CancelRunResponseSchema = z.object({
  runId: z.string().uuid(),
  status: z.literal('failed'),
  error: z.literal('CANCELLED_BY_USER'),
});
export type CancelRunResponse = z.infer<typeof CancelRunResponseSchema>;
```
- `TaskRunDetail` 字段 = `TaskRunSchema` 全部字段 + `taskName`（所属任务名）+ `log`（日志末尾最多 200,000 字符）+ `logTruncated`。
- `TaskRunStatusSchema` 等既有枚举不变（取消运行不新增状态值）。

#### 3.1.2 `shared/src/api.ts`（追加，不改既有 schema）
```ts
export const WebhookDeliveryPlatformSchema = z.enum(['github', 'gitlab']);
export type WebhookDeliveryPlatform = z.infer<typeof WebhookDeliveryPlatformSchema>;

export const WebhookDeliveryOutcomeSchema = z.enum([
  'accepted', 'ignored', 'unmatched', 'invalid_signature', 'invalid_payload', 'secret_unconfigured',
]);
export type WebhookDeliveryOutcome = z.infer<typeof WebhookDeliveryOutcomeSchema>;

export const WebhookDeliverySchema = z.object({
  id: z.string().uuid(),
  platform: WebhookDeliveryPlatformSchema,
  deliveryId: z.string().nullable(),
  eventType: z.string().nullable(),
  outcome: WebhookDeliveryOutcomeSchema,
  statusCode: z.number().int(),
  repoId: z.string().uuid().nullable(),
  eventId: z.string().uuid().nullable(),
  summary: z.string().nullable(),
  receivedAt: z.string().datetime(),
});
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;

export const WebhookDeliveryListSchema = z.object({
  items: z.array(WebhookDeliverySchema),
  total: z.number().int().nonnegative(),
});
export type WebhookDeliveryList = z.infer<typeof WebhookDeliveryListSchema>;
```

### 3.2 后端端点（轨道 A）

#### 3.2.1 `GET /api/tasks/:id/runs/:runId` — 运行详情
- 任务不存在 → `404 TASK_NOT_FOUND`（沿用 `taskOr404` 语义）；运行不存在或 `run.taskId !== task.id` → `404 RUN_NOT_FOUND`。
- 响应 `200` 为 `TaskRunDetail`（`TaskRun` 字段 + `taskName` = task.name + `log` + `logTruncated`）；`logTail` 仍按既有规则读取（末尾 2000 字符）。
- 日志读取规则（`readLogDetail(logPath)`，位于 `taskStore.ts` 并导出）：
  - 文件不存在/读取失败 → `{ log: '', logTruncated: false }`，不抛错。
  - 有界读取：最多读取文件末尾 `800_000` 字节（200,000 字符 × 每 UTF-8 字符最多 4 字节）字节窗口；窗口起点若截断多字节字符须丢弃不完整前导字节（参照既有 `readLogTail` 的 `trimPartialLeadingUtf8` 思路，不得产生替换乱码）；UTF-8 解码后截取末尾最多 `200_000` 字符（不拆分代理对）。
  - `logTruncated = (文件字节数 > 800_000) || (解码后文本字符数 > 200_000)`。
- 只读，不修改运行/任务状态；GET 不需要 Origin；Host 校验沿用全局 guard。

#### 3.2.2 `POST /api/tasks/:id/runs/:runId/cancel` — 取消运行
- Origin 校验沿用全局 `hostOriginGuard`（POST，缺失/不匹配 Origin → 403）。
- 任务不存在 → `404 TASK_NOT_FOUND`；运行不存在或不属于该任务 → `404 RUN_NOT_FOUND`；运行 `status !== 'running'` → `409 RUN_NOT_RUNNING`（error.code）。
- 成功：
  - 进程仍在运行：向进程组发送 SIGTERM（沿用 `terminateProcess` 的 SIGTERM→宽限期→SIGKILL 升级，异步执行不阻塞响应），并 `finalize` 该运行为 `status='failed'`、`exitCode=null`、`error='CANCELLED_BY_USER'`、`commitHash=null`、`finishedAt=now`，按既有 `emitTerminal` 追加一条 `task_run` 事件（detail.status='failed'、error 不新增字段，仅沿用现有 detail 字段）。
  - 孤儿运行（DB 中 `status='running'` 但无活动进程，如 daemon 重启遗留）：直接把行更新为 `status='failed'`、`finishedAt=now`、`exitCode=null`、`error='CANCELLED_BY_USER'`、`commitHash=null`，并追加同一条 `task_run` 事件。
  - 响应 `200` 为 `CancelRunResponse`：`{ runId, status: 'failed', error: 'CANCELLED_BY_USER' }`。
- `TaskRunner` 新增 `cancelRun(task: Task, runId: string): boolean`：仅当该运行属于 `task.id` 且可被终结（活动运行或 DB running 行）时返回 true；重复取消/已终态返回 false。不得影响既有 `cancelForDelete`/`stopAll` 行为。
- 任务详情中该运行随后为失败态；任务本身 `nextRunAt`/`enabled`/`archived` 不变；取消后允许按既有 `/api/tasks/:id/run` 立即再次运行。

#### 3.2.3 Webhook 投递历史存储（`webhook_deliveries`）
- `backend/src/store/db.ts` 在初始化 SQL 中追加（幂等 `IF NOT EXISTS`，不修改既有表）：
```sql
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  delivery_id TEXT,
  event_type TEXT,
  outcome TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  repo_id TEXT,
  event_id TEXT,
  summary TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_received ON webhook_deliveries(received_at DESC);
```
- 新模块 `backend/src/cloud/webhookDeliveryStore.ts` 导出 `WebhookDeliveryStore`（构造参数 `AppDatabase`），方法：
  - `record(input: Omit<WebhookDelivery, 'id' | 'receivedAt'> & { receivedAt?: string }): void`：`id = randomUUID()`，`receivedAt` 缺省 `new Date().toISOString()`；同步插入；插入后裁剪保留最新 200 条（按 `received_at DESC, rowid DESC` 排序，删除其余）；所有 DB 异常由调用方或内部吞掉（不得让 webhook 响应失败）。
  - `list(query: { limit: number; platform?: WebhookDeliveryPlatform; outcome?: WebhookDeliveryOutcome }): WebhookDeliveryList`：过滤后按 `received_at DESC, rowid DESC` 排序；`total` = 满足过滤条件的总行数（不受 limit 影响）；`items` = 前 `limit` 条；映射为 camelCase（`deliveryId`/`eventType`/`statusCode`/`repoId`/`eventId`/`receivedAt`）。
  - `clear(): void`：删除全部投递记录（不影响事件、任务、密钥、配置）。
- 记录规则（`backend/src/cloud/webhook.ts`，每次到达 `/api/webhooks/github` 或 `/api/webhooks/gitlab` 的请求恰好记录一条，记录失败静默吞掉、绝不改变 HTTP 响应码/响应体/事件入库行为）：
  - 字段：
    - `platform`：`github` | `gitlab`（按路由）。
    - `deliveryId`：GitHub 取 `x-github-delivery`，GitLab 取 `x-gitlab-event-uuid`；trim 后截断至 100 字符；缺失/空白 → `null`。
    - `eventType`：GitHub 取 `x-github-event`，GitLab 取 `x-gitlab-event`；trim 后截断至 100 字符；缺失/空白 → `null`。
    - `receivedAt`：请求开始时刻 `new Date().toISOString()`。
    - `summary` 与 `outcome`/`statusCode`/`repoId`/`eventId` 对应表：
      | 场景 | outcome | statusCode | repoId | eventId | summary |
      | --- | --- | --- | --- | --- | --- |
      | 密钥未配置（含 token store 不可用） | `secret_unconfigured` | 403 | null | null | `Webhook 密钥未配置` |
      | 签名/令牌校验失败 | `invalid_signature` | 401 | null | null | `签名或令牌校验失败` |
      | Content-Type 非应用 JSON 或 JSON 无效/非对象 | `invalid_payload` | 400 | null | null | `请求体不是有效 JSON` |
      | 验签通过但 normalize 结果为 null（ping / 未映射动作 / 未知事件） | `ignored` | 200 | null | null | `未映射或 ping 事件` |
      | 已映射事件但未匹配已注册仓库（含仓库已归档） | `unmatched` | 200 | null | null | `未匹配已注册仓库` |
      | 已映射且匹配仓库、已触发事件 append | `accepted` | 200 | 仓库 id | `mapped.id` | `mapped.event.action`（如 `cloud_push`/`pr_open`） |
  - **绝不**持久化请求体、请求头原文、签名、密钥、tunnel Host 等敏感或冗余数据；仅上表字段。
  - 注意：`invalid_payload`（含非 JSON Content-Type 与非法 JSON）与 `secret_unconfigured`/`invalid_signature` 也必须在返回错误前记录；响应码/响应体保持既有 `webhook.test.ts` 断言完全一致。
  - `/api/webhook/secret/rotate` 与 `/api/webhook/config` 不记录投递。

#### 3.2.4 投递历史 API
- `GET /api/webhook/deliveries?limit=<1..200>&platform=<github|gitlab>&outcome=<outcome>`：
  - 校验（zod）：`limit = z.coerce.number().int().min(1).max(200).default(50)`；`platform` 可选枚举；`outcome` 可选枚举；任一项非法（如 `limit=0`、`limit=abc`、`platform=foo`、`outcome=ok`、空串 `platform=`）→ `400 VALIDATION_FAILED`。
  - 响应 `200` 为 `WebhookDeliveryList`（`{ items, total }`，定义见 §3.2.3）。
  - GET 不需要 Origin；Host 校验沿用全局 guard。
- `DELETE /api/webhook/deliveries` → 清空全部投递记录，响应 `204` 无 body；Origin 校验沿用全局 `hostOriginGuard`（缺失/不匹配 Origin → 403）；不删除任何事件/任务/密钥/配置。
- 既有 `/api/webhook/config`、`POST /api/webhook/secret/rotate` 响应不变。

### 3.3 前端功能契约（轨道 B）

#### 3.3.1 API 端点与 fakeTransport
- `frontend/src/api/endpoints.ts`（类型从 `../types` 取，不得重复定义）：
  - `getTaskRunDetail(client, taskId: string, runId: string): Promise<TaskRunDetail>` → `GET /api/tasks/${encodeURIComponent(taskId)}/runs/${encodeURIComponent(runId)}`。
  - `cancelTaskRun(client, taskId: string, runId: string): Promise<CancelRunResponse>` → `POST /api/tasks/${encodeURIComponent(taskId)}/runs/${encodeURIComponent(runId)}/cancel`，JSON body `{}`（`postJson`）。
  - `getWebhookDeliveries(client, options: { limit?: number; platform?: WebhookDeliveryPlatform; outcome?: WebhookDeliveryOutcome } = {}): Promise<WebhookDeliveryList>` → `GET /api/webhook/deliveries?<params>`：始终带 `limit=<options.limit ?? 50>`，`platform`/`outcome` 仅在传入时附带；参数顺序 `limit`、`platform`、`outcome`（用 `URLSearchParams` 或手工拼接均可，但测试断言最终字符串一致）。
  - `clearWebhookDeliveries(client): Promise<void>` → `DELETE /api/webhook/deliveries`。
- `frontend/test/fakeTransport.ts` 扩展（既有 fake 路由与响应保持不变）：
  - `FakeTransportOptions` 新增可选：`taskRunLogs?: Record<string, { log: string; logTruncated?: boolean }>`、`webhookDeliveries?: WebhookDelivery[]`、`taskRunDetailError?: CloudReposErrorOption`（命中运行详情 GET 时返回错误）、`webhookDeliveriesError?: CloudReposErrorOption`。
  - `GET /api/tasks/:taskId/runs/:runId`：无对应 task → 404 `TASK_NOT_FOUND`；无对应 run → 404 `RUN_NOT_FOUND`；`taskRunDetailError` 存在则返回该错误；否则返回 `{ ...run, taskName: task.name, log: taskRunLogs?.[run.id]?.log ?? run.logTail, logTruncated: taskRunLogs?.[run.id]?.logTruncated ?? false }`。
  - `POST /api/tasks/:taskId/runs/:runId/cancel`：无对应 task/run → 404 同上；`run.status !== 'running'` → `409 RUN_NOT_RUNNING`；否则把内存 run 更新为 `status:'failed'`、`error:'CANCELLED_BY_USER'`、`finishedAt: new Date().toISOString()`、`exitCode:null`、`commitHash:null`，返回 200 `{ runId, status:'failed', error:'CANCELLED_BY_USER' }`。
  - `GET /api/webhook/deliveries`：`webhookDeliveriesError` 存在则返回该错误；校验 `limit`（默认 50，非整数或 <1 或 >200 → 400 `VALIDATION_FAILED`）、`platform`/`outcome` 枚举（非法或空串 → 400 `VALIDATION_FAILED`）；基于 `webhookDeliveries ?? []` 过滤，按 `receivedAt` 降序（相同时间保持较晚插入在前，即倒序后取较新），`total` = 过滤后总数，`items = slice(0, limit)`。
  - `DELETE /api/webhook/deliveries`：清空内存投递数组，返回 204（`webhookDeliveriesError` 存在时返回该错误）。
  - 不改任何既有 fake 路由行为；`reposManage.test.tsx`/`webhook.test.tsx` 既有断言须原样通过（新路由默认返回空列表成功）。

#### 3.3.2 运行详情页 `/automation/console/runs/:taskId/:runId`
- `App.tsx` 在 `/automation/console` 之后新增 `<Route path="/automation/console/runs/:taskId/:runId" element={<RunDetail />} />`；侧边栏「总控制台」NavLink 在该路径保持激活（现有无 `end` 的 NavLink 即可，不得改坏其他导航高亮）。
- `RunDetailProps { client?: ApiClient }`，默认 `apiClient`；用 `useParams` 取 `taskId`/`runId`，挂载或参数变化时调用 `getTaskRunDetail`；用取消标记避免过期响应覆盖。
- 页面根 `data-testid="run-detail-page"`，`h1` 文案「运行详情」，返回链接 `<Link to="/automation/console">返回总控制台</Link>` 始终可见（加载/错误/成功态均渲染）。
- 加载态：`加载中…`（可带骨架）。
- 加载失败（含 404/网络错误）：`role="alert" data-testid="run-detail-load-error"` 显示错误文案 + 按钮「重试」（`data-testid="run-detail-retry"`，重新请求）+ 返回链接。
- 成功态展示：
  1. 头部：任务名 `data-testid="run-detail-task-name"`；状态徽标 `data-testid="run-detail-status"` + `data-status={run.status}`，中文标签：`running` 运行中 / `success` 成功 / `failed` 失败 / `timeout` 超时 / `skipped` 已跳过。
  2. 元信息（`data-testid="run-detail-meta"`）：触发方式（`manual` 手动 / `schedule` 定时）、开始时间（`formatDateTime`）、结束时间（`finishedAt ? formatDateTime : '—'`）、耗时（`finishedAt` 为空显示 `—`；否则 `秒数 = max(0, round((finished-start)/1000))`，<60 显示 `${秒数} 秒`，否则 `${分} 分 ${余秒} 秒`）、退出码（`—` 或数字）、提交（有 `commitHash` 显示前 7 位加 `…`，否则 `—`）、任务 ID、运行 ID；`error` 非空时显示 `data-testid="run-detail-error"` 文案。
  3. 日志区：`h2` 文案「日志」；`logTruncated === true` 时显示提示 `data-testid="run-detail-truncated"` 文案「日志较长，仅显示末尾 200,000 字符」；`<pre data-testid="run-detail-log">{run.log || '（无日志）'}</pre>`；按钮「复制日志」（`data-testid="run-detail-copy"`，`log === ''` 时禁用）：调用 `navigator.clipboard.writeText(run.log)`，成功按钮文字变「已复制」，失败显示 `data-testid="run-detail-copy-error"` 文案「复制失败，请手动复制」；按钮「刷新」（`data-testid="run-detail-refresh"`）重新拉取详情。
  4. 取消运行：仅 `run.status === 'running'` 时渲染按钮「取消运行」（`data-testid="run-detail-cancel"`）；点击后禁用并显示「取消中…」，调用 `cancelTaskRun(client, taskId, runId)`；成功：重新拉取详情（显示 failed / CANCELLED_BY_USER）并 `showToast('已取消运行', 'success')`（无 Provider 时 no-op）；失败：显示 `role="alert" data-testid="run-detail-action-error"` 错误文案并恢复按钮可用。非 running 状态不得渲染取消按钮。
- `Tasks.tsx`：运行记录列表中每个 run（既有 `data-testid={`run-${run.id}`}`）新增 `<Link to={`/automation/console/runs/${task.id}/${run.id}`} data-testid={`run-detail-link-${run.id}`}>查看详情</Link>`；保留既有运行信息、`run.error`、`run-log-*` 的 `<details>`「查看日志」与所有既有 data-testid/文案不变（`tasks.test.tsx` 原样通过）。

#### 3.3.3 Webhook 投递历史（仓库管理 → Webhook）
- `ReposManage.tsx` 的现有 `section[aria-label="Webhook"]` 内、密钥区块之后新增子区块「投递历史」（`h3` 文案「投递历史」，容器 `data-testid="webhook-deliveries-section"`）：
  - 挂载时（与 webhook config 并行）调用 `getWebhookDeliveries(client, { limit: 20 })` 加载；加载态显示 `加载中…`（不覆盖 Webhook URL/密钥区）。
  - 头部按钮：「刷新投递历史」（`data-testid="webhook-deliveries-refresh"`，重新 GET）与「清空投递历史」（`data-testid="webhook-deliveries-clear"`，调用 `clearWebhookDeliveries(client)` 后清空本地列表并 `showToast('已清空投递历史', 'success')`；无 Provider no-op；加载中/清空中/列表为空时禁用）。
  - 错误态：`role="alert" data-testid="webhook-deliveries-error"` 显示错误文案（加载/刷新/清空失败）；不得影响既有 `webhookError` 区域与 Webhook 配置/密钥操作。
  - 空态：`data-testid="webhook-deliveries-empty"` 文案「暂无投递记录」。
  - 列表：`<ul data-testid="webhook-deliveries">`，每项 `data-testid={`webhook-delivery-${item.id}`}` + `data-outcome={item.outcome}`，显示：
    - 时间 `formatDateTime(item.receivedAt)`；
    - 平台标签：`github` → `GitHub`，`gitlab` → `GitLab`；
    - 结果标签（中文精确映射）：`accepted` 已接收 / `ignored` 已忽略 / `unmatched` 未匹配仓库 / `invalid_signature` 签名无效 / `invalid_payload` 请求体无效 / `secret_unconfigured` 密钥未配置；
    - `eventType` 非空时显示（`data-testid={`webhook-delivery-event-${item.id}`}`）；
    - `summary` 非空时显示（`data-testid={`webhook-delivery-summary-${item.id}`}`）；
    - `repoId` 非空时显示 `<Link to={`/repos/${item.repoId}`} data-testid={`webhook-delivery-repo-${item.id}`}>查看仓库</Link>`；
    - 不显示/不存储任何请求体、签名、密钥。
  - 新增样式复用现有 token 与样式约定，不引入新依赖；不得破坏 `webhook.test.tsx`/`reposManage.test.tsx` 既有断言（如 `role="alert"`、按钮名称与复制行为）。

#### 3.3.4 文档同步
- `README.md`：在 Web 功能与 HTTP API 章节补充：任务运行详情 `/automation/console/runs/:taskId/:runId`（完整日志末尾 200,000 字符/截断提示/复制/刷新/取消运行）、Webhook 投递历史（结果统计/清空、`webhook_deliveries` 存 events.db 内、仅存摘要不存 payload/签名/密钥）、新端点 `GET /api/tasks/:id/runs/:runId`、`POST /api/tasks/:id/runs/:runId/cancel`、`GET /api/webhook/deliveries`、`DELETE /api/webhook/deliveries`。保留 `backend/test/readme.test.ts` 全部必含字符串与既有章节内容。
- `Manual.tsx`：保持 9 个 h2 逐字与顺序、既有锚点 id、单 h1、无 `<main>`、既有 `manual.test.tsx` 断言全部保留；在「功能说明」补充运行详情页（完整日志/复制/刷新/取消运行）与 Webhook 投递历史（6 种结果、清空、仅摘要）；「快速上手」可补充入口说明。`manual.test.tsx` 仅追加新内容断言。

---

## 4. 测试计划

### 轨道 A（pi）
- `backend/test/taskRunDetail.test.ts`（使用 `taskApi.test.ts` 的 FakeChild/TaskRunner 注入模式）：
  1. 创建任务并运行后：`GET /api/tasks/:id/runs/:runId` 200，含 `taskName`、完整 `TaskRun` 字段、`log` 与 `logTail` 均反映日志；不存在 task → 404 `TASK_NOT_FOUND`；不存在 run 或 run 属于其他任务 → 404 `RUN_NOT_FOUND`。
  2. 日志截断：写入超过 200,000 字符（或 >800,000 字节）日志文件，`log` 长度恰 200,000、为原文末尾、`logTruncated=true`；短日志 `logTruncated=false`；含中文/多字节字符被字节窗口切分时不出现替换字符（`\uFFFD`）；日志缺失 → `log=''`、`logTruncated=false`。
  3. `POST /api/tasks/:id/runs/:runId/cancel`：运行中（FakeChild 未退出）→ 200 `{ runId, status:'failed', error:'CANCELLED_BY_USER' }`，进程组收到 SIGTERM，DB 行 `status=failed`/`finishedAt` 非空/`exitCode=null`/`error='CANCELLED_BY_USER'`，并产生 `task_run` 事件（status failed）；对已终态 run 再次取消 → 409 `RUN_NOT_RUNNING`；不存在 task/run → 404；无 Origin → 403；取消后再次 `POST /api/tasks/:id/run` 允许（非 409）。
  4. 孤儿 running 行（直接 `store.createRun` 无活动进程）取消 → 200 且行变 failed/CANCELLED_BY_USER、事件追加。
- `backend/test/webhookDeliveries.test.ts`（使用 `webhook.test.ts` 的真实 socket + `createServer` 注入模式，临时 home/db）：
  1. 未配置密钥调用 GitHub/GitLab → 403 且记录 `secret_unconfigured`（statusCode 403、platform、deliveryId/eventType 正确截断、summary 精确）；轮换密钥后错误签名/错误 token → 401 记录 `invalid_signature`；非 JSON Content-Type 与非法 JSON → 400 记录 `invalid_payload`；ping → 200 记录 `ignored`；未注册仓库的合法 push → 200 `unmatched`；已注册 GitHub push/PR → 200 `accepted`（repoId + eventId = mapped.id、summary = action）；GitLab push → accepted。
  2. 投递记录不落原始 payload/签名/密钥（查询内存/DB 文本，确认不含 payload 中独特标记、不包含 secret/签名）。
  3. `GET /api/webhook/deliveries`：按 `received_at DESC` 排序；`limit` 截断；`total` 为过滤后总数；`platform`/`outcome` 过滤；非法 `limit=0/201/abc`、`platform=foo`、`outcome=ok`、`platform=` → 400 `VALIDATION_FAILED`；响应通过 `WebhookDeliveryListSchema.parse`。
  4. 保留上限：连续记录 205 条后仅保留最新 200 条（旧 5 条被裁剪），total=200。
  5. `DELETE /api/webhook/deliveries`：缺 Origin → 403；带 Origin → 204 且列表清空、events 数量/密钥配置不变；响应 `204` 空 body。
  6. 既有 `webhook.test.ts` 未修改且全过。
- `shared/test/api.test.ts` 追加：`TaskRunDetailSchema`/`CancelRunResponseSchema`/`WebhookDeliverySchema`/`WebhookDeliveryListSchema` 合法样本通过、非法样本（logTruncated 非布尔、status 非 failed、outcome 非法、eventId 非 uuid、limit/items 类型错等）抛 ZodError。
- 自测：`PATH=/Users/oscar/.nvm/versions/node/v26.15.1/bin:$PATH` 下 `cd shared && npm run typecheck && npm run lint && npm run build && npm test`；`cd backend && npm run typecheck && npm run lint && npm run build && npm test`。

### 轨道 B（codebuddy）
- `fakeTransport.ts` 按 §3.3.1 扩展。
- `runDetail.test.tsx`（新增）：直接渲染 `<MemoryRouter initialEntries={[`/automation/console/runs/${TASK_ID}/${RUN_ID}`]}><Routes><Route path="/automation/console/runs/:taskId/:runId" element={<RunDetail client={client} />} /></Routes></MemoryRouter>`：
  - 加载态 → 详情：任务名、状态标签、触发/时间/耗时（如 1 分 5 秒）/退出码/提交/错误、日志内容、截断提示、返回链接；
  - 日志为空显示「（无日志）」且复制按钮禁用；
  - 加载失败（404/错误）→ `role="alert"` + 重试按钮重新请求成功；
  - 复制日志成功（mock clipboard）按钮变「已复制」；失败显示错误文案；
  - 刷新按钮重新 GET；
  - running 状态显示「取消运行」→ 点击调用 POST cancel、重新 GET 后显示失败/CANCELLED_BY_USER、取消按钮消失、toast「已取消运行」（用 ToastProvider 包裹断言）；取消失败显示 `run-detail-action-error`；非 running 不显示取消按钮；
  - Tasks 页面渲染运行记录含「查看详情」链接且 href 正确（既有 tasks.test.tsx 不改且全过）。
- `webhookDeliveries.test.tsx`（新增）：渲染带 Home/MemoryRouter 的 `ReposManage client={client}`（fakeTransport 预置多种 outcome/platform 的 deliveries）：
  - 加载并展示列表项时间/平台/中文结果标签/summary/eventType/repo 链接 href；
  - 空态「暂无投递记录」、错误态 `role="alert"`；
  - 刷新按钮重新 GET；
  - 清空按钮调用 DELETE、列表变为空态、ToastProvider 下出现 toast「已清空投递历史」；清空失败显示错误；
  - 既有 Webhook URL/密钥区域仍正常（`webhook.test.tsx` 原样通过）。
- `routing.test.tsx`：仅追加一个用例：`renderAt(`/automation/console/runs/${TASK_ID}/${RUN_ID}`)` 渲染「运行详情」h1 与返回总控制台链接，且侧边栏「总控制台」`aria-current="page"`；既有用例全部保持不变（注意 `routing` 的 fetch stub 可传入含 taskRuns 的 fakeTransport，或接受错误态标题）。
- `manual.test.tsx`：追加断言覆盖「运行详情」「取消运行」「投递历史」「webhook_deliveries」/新端点等文档内容；保留既有断言。
- 自测：`PATH=/Users/oscar/.nvm/versions/node/v26.15.1/bin:$PATH` 下 `cd frontend && npm run typecheck && npm run lint && npm run build && npm test`。

### 全量验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` → `bash scripts/test.sh` RESULT: PASS（含 shared/backend/frontend 全部既有与新增测试）。
2. `cd e2e && npx playwright test` → 6 passed（不得改 e2e）。
3. 重启 daemon（`nohup node backend/dist/cli.js start --no-open`）→ 真实 API 冒烟：
   - `GET /api/tasks/00000000-0000-4000-8000-000000000000/runs/00000000-0000-4000-8000-000000000000` → 404 `TASK_NOT_FOUND`；`POST` 同路径 `/cancel` 无 Origin → 403，带 Origin → 404 `TASK_NOT_FOUND`。
   - `POST /api/webhooks/github`（body `{}`、`content-type: application/json`、`x-hub-signature-256: sha256=000…`、`x-github-delivery: smoke-13`）→ 401 `WEBHOOK_SIGNATURE_INVALID`（若当前未配置密钥则 403 `WEBHOOK_SECRET_NOT_CONFIGURED`）；随后 `GET /api/webhook/deliveries?limit=5` → 200 `{items,total}` 且 items 顶部含 platform=github、deliveryId=`smoke-13`、outcome=`invalid_signature`（或 `secret_unconfigured`）对应 statusCode；`?limit=0`/`?platform=foo` → 400 `VALIDATION_FAILED`；带 Origin `DELETE /api/webhook/deliveries` → 204，再 GET → 200 `{items:[],total:0}`（清理冒烟记录）。
   - 正向运行详情/取消/日志截断与 6 种投递结果由后端 `taskRunDetail.test.ts`、`webhookDeliveries.test.ts` 全量测试覆盖。
4. 浏览器走查：`/manage` 加载无错误，Webhook 区出现「投递历史」空态（或列表），触发一次上述无效 webhook 后点「刷新投递历史」可见对应记录（GitHub / 签名无效或密钥未配置 / summary），点「清空投递历史」后变空态；`/automation/console` 正常；访问 `/automation/console/runs/<不存在uuid>/<不存在uuid>` 显示「运行详情」标题、`role="alert"` 加载错误与「重试」「返回总控制台」链接、侧边栏「总控制台」高亮；`/manual` 9 个 h2 顺序不变且含「运行详情」「投递历史」内容；无控制台错误/意外 `role="alert"`。
5. 落 `docs/acceptance-phase-13.md` → `git add -A && git commit` + `git push origin main`（不升版本、不打 tag/Release）。

---

## 5. 退出标准
1. §3.1–3.3 全部契约实现；新类型单一来源 `shared/src/*`，前端无重复定义。
2. 轨道 A：shared/backend typecheck/lint/build/test 全过；新增 `taskRunDetail.test.ts`、`webhookDeliveries.test.ts`、`shared/test/api.test.ts` 追加用例全过；既有后端测试不改且全过（`webhook.test.ts` 原样通过）。
3. 轨道 B：frontend typecheck/lint/build/test 全过；新增 `runDetail.test.tsx`、`webhookDeliveries.test.tsx` 全过；既有测试仅 `fakeTransport.ts`/`routing.test.tsx`/`manual.test.tsx` 按约定变更且有充分理由，其余原样通过（`tasks.test.tsx`/`webhook.test.tsx`/`reposManage.test.tsx`/`theme`/`settings`/`statCards`/`noRealNetwork` 等）。
4. `bash scripts/test.sh` RESULT: PASS；`e2e` 6 passed；真实 API + 浏览器走查通过。
5. 边界：`scripts/test.sh`/`e2e/**` 未改；零新依赖；版本保持 `1.0.0`；既有表结构不变，仅新增 `webhook_deliveries` 表（幂等 CREATE IF NOT EXISTS）；投递记录不保存 payload/headers/签名/密钥。
6. 文档 `README.md` 与 `Manual.tsx` 同步且 `readme.test.ts`/`manual.test.tsx`/e2e 手册用例通过。

## 6. 非本阶段范围
- 不做任务运行日志实时流式推送（SSE/WebSocket）、不做跨任务全局运行列表或运行统计、不做投递历史 UI 多条件筛选/分页（仅最近 20 条 + 刷新/清空）、不做 Webhook 重放、不做证据/审计日志导出。
- 不升版本、不发 Release、不改依赖、不做响应式/PWA/commit diff（后续 Phase）。

## 7. 协调点
- spec 连续 3 次 PASS 后，opencode 同时 dispatch 轨道 A（pi）与轨道 B（codebuddy），契约交汇点为 `shared/src/task.ts` 的 `TaskRunDetail`/`CancelRunResponse`、`shared/src/api.ts` 的 `WebhookDelivery*` 与 §3.2 端点 URL/字段。
- pi 先完成 shared 两个文件的追加并执行 `cd shared && npm run build` 生成 `shared/dist/index.d.ts`，再实现后端与测试；codebuddy 用 `../types` 引用，若并行初期尚未看到新类型，先实现 RunDetail/投递历史页面与样式等不依赖新类型的部分，待 shared 构建后再接入 endpoints 与 fakeTransport，禁止自行修改 `shared/**`。
- 两轨各自向 codex 提交 `[DEV-DONE]`，各自连续 3 次 PASS（FAIL 清零重计）；均 3/3 后 opencode 执行全量阶段验收、提交、推送与 `[DONE]`。
