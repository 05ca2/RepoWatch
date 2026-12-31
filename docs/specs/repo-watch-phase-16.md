# Repo Watch — Phase 16 Spec v2：实时监测自动化 + 自动化开关/分布 + 3 分钟同步可调

> 状态：v2（修正 v1 审核意见：明确 Settings 新增第 5 个「同步」区块与 `settingsPage.test.tsx` 的兼容性——该测试仅逐一断言既有 4 个 h2 存在、不断言数量，原样通过），待 codex 审核（连续 3 次 PASS 后方可 dispatch）
> 基线：v1.0.0 + Phase 15（commit `6e39483` / `4a9c8ab`）
> 轨道 A（pi）：`shared/src/task.ts`、`shared/test/api.test.ts`、`backend/src/**`、后端测试（新增）
> 轨道 B（codebuddy）：`frontend/**`、`README.md`、`README.en.md`
> 验收：opencode（固定 `scripts/test.sh` + e2e + 真实 API + 浏览器走查 + `docs/acceptance-phase-16.md` + Release 更新）

---

## 1. 背景与目标

用户指令（2026-12-31）：自动化分为两种 —— **实时监测自动化**（新）与 **定时自动化**（已有）。实时监测自动化在监测到符合规则的文件时自动处理（例：仓库放入会议转写文件 → 自动整理成会议纪要）。两类自动化可在**侧边栏下半部分**开关、并可**调节分布**。同时所有云端仓库轮询默认加快为 **每 3 分钟**一次，且可在设置中**调节同步速度**。

本阶段交付：
1. **实时监测自动化（watch task）**：复用现有任务栈（TaskRunner / task_runs / 日志 / 运行详情 / 取消 / 通知 / 自动 commit），新增任务类型 `watch`：按仓库 + 文件 glob 匹配 + 触发动作（add/modify/rename）+ 智能体 + Prompt（支持 `{{file}}` / `{{fileName}}` / `{{repo}}` / `{{date}}`）；文件事件到达时自动启动运行。
2. **任务模型扩展**：`Task` 增加可选 `type`（`schedule` | `watch`）、`watchPattern`、`watchActions`；`TaskRunTrigger` 增加 `watch`；既有定时任务行为与响应保持兼容。
3. **自动化设置**：全局开关 `realtimeAutomationEnabled`、`scheduledAutomationEnabled` 与 `syncIntervalMs`（默认 `180000` = 3 分钟，可选 1/3/5/10 分钟），SQLite `settings` 表持久化，`GET/PATCH /api/automation/settings`。
4. **侧边栏下半部分**：两个开关（实时监测自动化 / 定时自动化）+ 分布滑块（调节下半部分高度占比 15%–60%，默认 35%，持久化 `repo-watch-sidebar-automation`），折叠态保留紧凑开关。
5. **同步速度**：CloudPoller 默认 3 分钟；设置页新增「同步」区块可选 1/3/5/10 分钟，修改后持久化并即时重排所有云端轮询定时器（本地 fs 实时监听与 git 轮询 30s 不变）。
6. **文档**：README（中英）、站内手册（中英）补充两类自动化、侧边栏开关/分布、3 分钟默认同步与可调；Release 验收时双语更新。

不新增依赖；版本保持 `1.0.0`；不修改 `scripts/test.sh` 与 `e2e/**`；不修改既有测试文件（只新增测试文件）。

---

## 2. 交付物与边界

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/task.ts                          # 扩展 Task/TaskRunTrigger/Create/Update 与 AutomationSettings schemas（§3.1）
shared/test/api.test.ts                     # 仅追加新 schema 用例（保留既有用例）
backend/src/store/db.ts                     # tasks 新增列（幂等迁移）+ settings 表（§3.2）
backend/src/store/settingsStore.ts          # 新建 AutomationSettingsStore（§3.2）
backend/src/tasks/taskStore.ts              # 读写 type/watch_pattern/watch_actions（§3.3）
backend/src/tasks/taskRunner.ts             # startRun 支持 watch 上下文；replacePlaceholders 支持 {{file}}/{{fileName}}（§3.3）
backend/src/tasks/watchPattern.ts           # 新建 matchWatchPattern glob 匹配（§3.4）
backend/src/tasks/watchEngine.ts            # 新建 TaskWatchEngine（§3.4）
backend/src/tasks/scheduler.ts              # 增加 enabled 开关门控（§3.5）
backend/src/cloud/cloudPoller.ts            # 默认 3 分钟 + getIntervalMs + reschedule()（§3.5）
backend/src/daemon.ts                       # 接线 settings/watchEngine/scheduler 门控/cloud interval/reschedule（§3.5）
backend/src/http/server.ts                  # 任务路由支持 watch；新增 GET/PATCH /api/automation/settings（§3.6）
backend/test/watchAutomation.test.ts        # 新增（§4）
backend/test/automationSettings.test.ts     # 新增（§4）
```
- **禁止**：改 `frontend/**`、`README.md`、`README.en.md`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 依赖与版本；改既有后端测试（`taskApi.test.ts`/`taskScheduler.test.ts`/`taskRunDetail.test.ts`/`cloudPoller.test.ts`/`cloudDaemon.test.ts` 等原样保留）；改既有 tasks/task_runs 表已存在列语义；改既有定时任务成功/失败/超时/跳过/commit 语义；新增依赖。

### 轨道 B（codebuddy，`frontend/` + 文档）
```
frontend/src/automation/AutomationContext.tsx  # 新建 AutomationSettingsProvider/useAutomationSettings（§3.7.1）
frontend/src/api/endpoints.ts                  # getAutomationSettings / updateAutomationSettings
frontend/src/components/Sidebar.tsx + styles/sidebar.module.css  # 下半部分开关 + 分布滑块 + CSS 变量（§3.7.2）
frontend/src/pages/Settings.tsx                # 新增「同步」区块（同步间隔选择）（§3.7.3）
frontend/src/components/Layout.tsx             # 包裹 AutomationSettingsProvider
frontend/src/pages/Tasks.tsx + styles/tasks.module.css  # 定时/实时两类页签、watch 表单与卡片（§3.7.4）
frontend/src/utils/format.ts                   # TRIGGER_LABELS 增加 watch（§3.7.5）
frontend/src/i18n/messages.ts                  # 新增全部 zh/en 文案键（键对齐）
frontend/test/fakeTransport.ts                 # 支持 /api/automation/settings 与 watch 任务字段（§3.7.6）
frontend/test/watchAutomation.test.tsx         # 新增（§4）
frontend/test/automationPanel.test.tsx         # 新增（§4）
README.md、README.en.md、Manual.tsx、ManualEn.tsx  # 文档同步（§3.8）
```
- **禁止**：改 `backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 依赖与版本；改既有测试文件（`tasks.test.tsx`/`sidebar.test.tsx`/`settingsPage.test.tsx`/`settings.test.tsx`/`i18n.test.tsx`/`routing.test.tsx`/`starPrompt.test.tsx`/`noRealNetwork.test.tsx`/`manual.test.tsx`/`manualEn.test.tsx` 等原样保留）；修改 `repo-watch-settings` 既有字段精确持久化（自动化设置与侧边栏分布使用独立 key / 后端）；新增依赖。
- **并行协调**：轨道 A 先落 `shared/src/task.ts` 并执行 `cd shared && npm run build` 生成 `shared/dist/index.d.ts` 后邮件通知 codebuddy；轨道 B 若初期看不到新类型，先实现不依赖新类型的页面/样式/测试骨架，待 shared 构建后接入类型与 fakeTransport。禁止 codebuddy 自行改 shared/**。

---

## 3. 契约（唯一事实来源）

### 3.1 Shared 类型（`shared/src/task.ts`，仅追加/兼容扩展）

```ts
export const TaskTypeSchema = z.enum(['schedule', 'watch']);
export type TaskType = z.infer<typeof TaskTypeSchema>;

export const WatchActionSchema = z.enum(['add', 'modify', 'rename']);
export type WatchAction = z.infer<typeof WatchActionSchema>;

export const TaskRunTriggerSchema = z.enum(['schedule', 'manual', 'watch']); // 追加 'watch'
```
- `TaskSchema` 兼容扩展（新字段全部可选，既有 fixture/测试对象无需改动）：
  - `cron: z.string().max(100)`（允许空串；定时任务仍由路由/创建 schema 校验 cron 合法性；既有定时任务 cron 必填）。
  - `type: TaskTypeSchema.optional()`
  - `watchPattern: z.string().max(200).nullable().optional()`
  - `watchActions: z.array(WatchActionSchema).min(1).max(3).nullable().optional()`
  - 其余字段不变。
- `CreateTaskBodySchema`：
  - 保留 `name`、`repoId`、`agent`、`prompt`、`templateId`（可选默认 null）、`enabled`（可选默认 true）。
  - `type: TaskTypeSchema.optional()`；`cron: z.string().max(100).optional()`；`watchPattern: z.string().min(1).max(200).optional()`；`watchActions: z.array(WatchActionSchema).min(1).max(3).optional()`。
  - `.superRefine`：`(type ?? 'schedule') === 'schedule'` 时要求 `cron` 存在且 trim 非空，否则 issue；`type === 'watch'` 时要求 `watchPattern` 存在且 trim 非空，否则 issue。
  - 既有 POST 不带 type/cron 非法场景：`cron: 'not a cron'` 仍由路由 `parseCronOrThrow` 返回 400；缺 cron/空 cron 由 schema 返回 400。
- `UpdateTaskBodySchema`：保留 `name/agent/prompt/cron/enabled/archived`，追加 `watchPattern: z.string().min(1).max(200).optional()`、`watchActions: z.array(WatchActionSchema).min(1).max(3).optional()`；仍要求至少一个字段（refine）。
- 自动化设置 schema（同文件导出）：
```ts
export const SYNC_INTERVAL_OPTIONS = [60_000, 180_000, 300_000, 600_000] as const;
export const SyncIntervalMsSchema = z.union([
  z.literal(60_000), z.literal(180_000), z.literal(300_000), z.literal(600_000),
]);
export const DEFAULT_AUTOMATION_SETTINGS = {
  realtimeAutomationEnabled: true,
  scheduledAutomationEnabled: true,
  syncIntervalMs: 180_000,
} as const;
export const AutomationSettingsSchema = z.object({
  realtimeAutomationEnabled: z.boolean(),
  scheduledAutomationEnabled: z.boolean(),
  syncIntervalMs: SyncIntervalMsSchema,
});
export type AutomationSettings = z.infer<typeof AutomationSettingsSchema>;
export const UpdateAutomationSettingsBodySchema = z.object({
  realtimeAutomationEnabled: z.boolean().optional(),
  scheduledAutomationEnabled: z.boolean().optional(),
  syncIntervalMs: SyncIntervalMsSchema.optional(),
}).refine(value => Object.keys(value).length > 0, { message: 'At least one field is required' });
export type UpdateAutomationSettingsBody = z.infer<typeof UpdateAutomationSettingsBodySchema>;
```
- 不新增内置任务模板（既有 `taskApi.test.ts` 断言 templates 长度为 1，保持不动）。
- `shared/test/api.test.ts` 仅追加用例：watch TaskSchema 解析（含 type/watchPattern/watchActions）；TaskRunTrigger 接受 `watch`；CreateTaskBodySchema schedule 缺 cron 抛错、watch 缺 watchPattern 抛错、watch 合法通过；UpdateTaskBodySchema 接受 watchPattern/watchActions；AutomationSettings/UpdateAutomationSettingsBody 合法/非法（`syncIntervalMs: 120000` 抛错、空 body 抛错）。

### 3.2 DB 迁移与 AutomationSettingsStore

- `backend/src/store/db.ts`：
  - `tasks` 建表语句新增列：`type TEXT NOT NULL DEFAULT 'schedule'`、`watch_pattern TEXT`、`watch_actions TEXT`。
  - 幂等迁移：读取 `pragma table_info(tasks)`，缺失 `type` / `watch_pattern` / `watch_actions` 时分别 `ALTER TABLE tasks ADD COLUMN ...`（`type TEXT NOT NULL DEFAULT 'schedule'`，其余 TEXT）；既有行默认 `type='schedule'`。
  - 新增幂等表：`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`。
- 新建 `backend/src/store/settingsStore.ts` 导出 `AutomationSettingsStore`（构造参数 `AppDatabase`）：
  - `get(): AutomationSettings`：读取 `settings` 表 `key='automation'` 的 JSON；缺失/非法 JSON/字段类型或取值非法时逐字段回落默认值（`DEFAULT_AUTOMATION_SETTINGS`），不抛错；`syncIntervalMs` 仅允许 60000/180000/300000/600000，否则回落 180000。
  - `update(patch: Partial<AutomationSettings>): AutomationSettings`：与当前值合并 → 校验/规范化 → 写入 `settings`（`INSERT ... ON CONFLICT(key) DO UPDATE`，value 为 JSON）→ 返回完整新值。不抛 DB 异常以外错误。

### 3.3 TaskStore 与 TaskRunner 扩展

- `TaskStore`：
  - `TaskRow` 增加 `type: string; watch_pattern: string | null; watch_actions: string | null`。
  - `toTask` 返回 `type: row.type === 'watch' ? 'watch' : 'schedule'`、`watchPattern: row.watch_pattern ?? null`、`watchActions`: 解析 JSON 数组（非法/空 → null），其余字段不变。
  - `insertTask`/`updateTask` SQL 增加 `type`、`watch_pattern`、`watch_actions` 列；`watchActions` 序列化为 JSON 或 null；`type` 取 `task.type ?? 'schedule'`。
  - 既有 raw SQL 旧列插入（`taskApi.test.ts` legacy qwen）因列默认值 `'schedule'` 继续可用。
- `TaskRunner`：
  - `replacePlaceholders(prompt: string, repoName: string, date: Date, filePath?: string): string`：
    - 既有 `{{date}}`（本地 YYYY-MM-DD）、`{{repo}}` 行为不变；
    - 新增 `{{file}}` = `filePath ?? ''`；`{{fileName}}` = `filePath` 的 POSIX basename（无 filePath 时 `''`）。
  - `startRun(task: Task, trigger: TaskRunTrigger, context?: { filePath?: string }): string`：`ActiveRun` 记录 `filePath`；`execute` 使用 `replacePlaceholders(task.prompt, repo.name, this.now(), active.filePath)`；既有调用（无 context）行为不变。
  - 其余（日志、超时、commit、事件、cancelRun、stopAll、recordSkipped）不变。

### 3.4 实时监测引擎（`backend/src/tasks/watchPattern.ts` + `watchEngine.ts`）

- `watchPattern.ts` 导出 `matchWatchPattern(pattern: string, filePath: string): boolean`：
  - 归一化：反斜杠→`/`，去除前导 `./`；`filePath` 为仓库相对 POSIX 路径；大小写敏感。
  - glob 语义：`*` 匹配任意非 `/` 字符；`**` 匹配任意字符（含 `/`）；`**/` 匹配零个或多个目录前缀（`a/**/b` 同时匹配 `a/b` 与 `a/x/y/b`）；`?` 匹配单个非 `/` 字符；其余正则元字符转义；整串锚定 `^...$`。空 pattern 或空路径返回 false。
- `watchEngine.ts` 导出 `TaskWatchEngine`：
```ts
interface TaskWatchEngineOptions {
  store: TaskStore; runner: TaskRunner; registry: Registry; events: EventStore;
  enabled?: () => boolean;   // 默认 () => true（daemon 传 realtimeAutomationEnabled）
  cooldownMs?: number;       // 默认 30_000
  now?: () => Date;          // 默认 () => new Date()
}
class TaskWatchEngine {
  constructor(options: TaskWatchEngineOptions);
  start(): void;             // 幂等：events.onEvent 订阅；保存取消订阅函数
  stop(): void;              // 幂等：取消订阅
  handleEvent(event: Event): void; // 可测试入口（订阅回调也调用它）
}
```
- 事件处理规则：
  1. `enabled?.() === false` → 直接返回（不产生运行/事件）。
  2. 仅处理 `event.category === 'file'` 且 `event.action ∈ {'add','modify','rename'}` 且 `event.filePath` 非空（rename 使用 `event.filePath` = newPath）。
  3. 遍历 `store.listTasks()` 中 `(task.type ?? 'schedule') === 'watch'`、`task.enabled`、`!task.archived`、`task.repoId === event.repoId` 的任务：
     - `actions = task.watchActions ?? ['add','modify']`；`!actions.includes(event.action)` → 跳过；
     - `task.watchPattern` 为空或 `matchWatchPattern(task.watchPattern, event.filePath)` 为 false → 跳过；
     - 冷却：key `${task.id}\u0000${event.filePath}`，距上次触发（`now()`）< `cooldownMs` → 跳过（静默，无运行/事件）；通过后立即记录本次时间戳（即使后续跳过也不重复触发）；
     - 仓库检查：`registry.get(task.repoId)` 必须存在、未归档、`type === 'local'`、`path` 非空且 `fs.existsSync(path)`；否则 `runner.recordSkipped(task, 'watch', 'REPO_UNAVAILABLE')`；
     - 若 `runner.isRunning(task.id)` → 静默跳过（不记录 skipped，避免文件事件洪泛）；
     - 否则 `runner.startRun(task, 'watch', { filePath: event.filePath })`。
  4. 单个事件命中多个 watch 任务时逐个独立处理；一个任务异常不得中断其他任务（try/catch 包裹单个任务处理并 console.warn 不含敏感数据）。
- 由 daemon 在 listen 后与 scheduler 一起 `start()`；停止时先 `watchEngine.stop()` 再 `taskScheduler.stop()`。

### 3.5 调度门控、CloudPoller 动态间隔与 daemon 接线

- `TaskScheduler` 增加选项 `enabled?: () => boolean`；`tick()` 开头若 `enabled` 存在且返回 false → 立即 return（不推进 nextRunAt、不产生 skipped/run/事件）。`start/stop/tick` 其余语义不变。
- `CloudPoller`：
  - `CloudPollerOptions` 增加 `getIntervalMs?: () => number`；未提供时 `intervalMs = options.intervalMs ?? 180_000`（默认 3 分钟，原 5 分钟改为 3 分钟）。
  - `schedule()` 使用 `const interval = this.getIntervalMs?.() ?? this.intervalMs`；delay = `Math.max(interval, until - now)`；其余不变。
  - 新增公开方法 `reschedule(): void`：未 stopped 时清除现有 timer 并重新 `schedule()`（不触发立即 poll）。
- `daemon.ts`：
  - `MonitoringService` 构造时创建 `readonly automationSettings = new AutomationSettingsStore(this.database)`。
  - `startRepository` 创建 CloudPoller 时：若 `this.cloudPollerOptions?.intervalMs === undefined && this.cloudPollerOptions?.getIntervalMs === undefined`，传入 `getIntervalMs: () => this.automationSettings.get().syncIntervalMs`；否则保持测试注入的 options 行为不变（既有 cloudDaemon 测试 `intervalMs: 60_000` 不受影响）。
  - `MonitoringService.rescheduleCloudPollers(): void`：遍历 pollers，若对象有 `reschedule` 方法则调用。
  - `runDaemon`：
    - `TaskScheduler` 传 `enabled: () => service.automationSettings.get().scheduledAutomationEnabled`；
    - 创建 `TaskWatchEngine`（`enabled: () => service.automationSettings.get().realtimeAutomationEnabled`）；
    - `createServer` 传入 `automationSettings: service.automationSettings`、`onAutomationSettingsChanged: () => service.rescheduleCloudPollers()`；
    - listen 后 `watchEngine.start(); taskScheduler.start();`；stop 时 `watchEngine.stop(); await taskScheduler.stop(); await service.stop();`。

### 3.6 HTTP API

- 任务路由扩展（`backend/src/http/server.ts`）：
  - `GET /api/tasks`：query 增加可选 `type: TaskTypeSchema`（zod）；无 type 返回全部（既有行为）；有 type 时按 `(task.type ?? 'schedule') === type` 过滤；`repoId` 过滤保留。
  - `POST /api/tasks`：
    - `type = body.type ?? 'schedule'`；schedule 仍 `parseCronOrThrow(body.cron!)`；repo 404/410/422 与 agent 422 检查顺序/语义不变。
    - schedule 任务字段与既有完全一致（`cron`, `templateId: body.templateId ?? null`, `nextRunAt` 计算规则不变, `type: 'schedule'`, `watchPattern: null`, `watchActions: null`）。
    - watch 任务：`cron: ''`、`templateId: null`、`nextRunAt: null`、`type: 'watch'`、`watchPattern: body.watchPattern!`、`watchActions: body.watchActions ?? ['add','modify']`；`enabled` 默认 true、`archived: false`、时间戳同既有。返回 201 Task。
  - `PATCH /api/tasks/:id`：
    - 既有检查/规则全部保留（archived+running 409、agent 可用性、schedule 的 nextRunAt 重算）。
    - 若任务为 `watch`：body 含 `cron` → 400 `VALIDATION_FAILED`（message 任意）；`watchPattern`/`watchActions` 更新生效；`nextRunAt` 始终 null；`enabled/archived/name/agent/prompt` 更新同既有；归档时 nextRunAt=null。
    - 若任务为 `schedule`：body 含 `watchPattern` 或 `watchActions` → 400 `VALIDATION_FAILED`；其余行为不变（`parseCronOrThrow` 当 body.cron 提供）。
    - 既有 PATCH 测试（改名/cron/禁用/归档/恢复/同值 agent）必须原样通过。
  - 其余 `/api/tasks/:id/run`、`/runs`、`/runs/:runId`、`/runs/:runId/cancel`、`DELETE /api/tasks/:id` 对 watch 任务同样可用（手动运行 watch 任务 trigger='manual'，占位符 `{{file}}`/`{{fileName}}` 为空串）。
- 新增自动化设置路由：
  - `GET /api/automation/settings` → 200 `AutomationSettings`（默认 `{realtimeAutomationEnabled:true, scheduledAutomationEnabled:true, syncIntervalMs:180000}`）。
  - `PATCH /api/automation/settings`：Origin 校验沿用全局 `hostOriginGuard`（缺/错 Origin → 403）；body 用 `UpdateAutomationSettingsBodySchema` 校验（空 body/非法 syncIntervalMs/类型错 → 400 `VALIDATION_FAILED`）；调用 `automationSettings.update(body)`，触发 `services.onAutomationSettingsChanged?.(next)`，返回 200 新设置。
  - `HttpServices` 增加可选 `automationSettings?: AutomationSettingsStore`、`onAutomationSettingsChanged?: (settings: AutomationSettings) => void`；默认 `new AutomationSettingsStore(services.store.database)`。

### 3.7 前端契约

#### 3.7.1 AutomationContext 与 endpoints
- `frontend/src/api/endpoints.ts`：
  - `getAutomationSettings(client: ApiClient): Promise<AutomationSettings>` → `GET /api/automation/settings`
  - `updateAutomationSettings(client: ApiClient, body: UpdateAutomationSettingsBody): Promise<AutomationSettings>` → `PATCH /api/automation/settings`（JSON body）
  - 类型从 `../types`（shared re-export）取，不重复定义。
- 新建 `frontend/src/automation/AutomationContext.tsx`：
  - 导出 `AutomationSettingsProvider({ client = apiClient, children })` 与 `useAutomationSettings()`。
  - context 默认值：`settings: DEFAULT_AUTOMATION_SETTINGS`、`loading: false`、`error: null`、`updateSettings: async () => undefined`、`reload: () => undefined`（无 Provider 的既有单测不发起网络请求、不报错）。
  - Provider 挂载时调用 `getAutomationSettings(client)`（带过期响应取消标记），成功更新 settings，失败设置 `error`（保持默认/上次 settings）。
  - `updateSettings(patch)` 调用 `updateAutomationSettings(client, patch)`，成功以返回值更新 settings 并清 error；失败设置 error 并保持原 settings（返回 rejected 或吞掉？定义：返回 Promise<void>，失败时设置 error 不抛出，UI 可继续操作）。
  - `reload()` 重新 GET。
  - `Layout.tsx` 用 `<AutomationSettingsProvider>` 包裹现有内容（Sidebar/Settings/Tasks 等可访问）。

#### 3.7.2 侧边栏下半部分开关与分布
- `Sidebar.tsx`：
  - 在 `<aside>` 内、`</nav>` 之后、折叠按钮之前新增 `div[data-testid="sidebar-automation-panel"]`（位于侧边栏下半部分）：
    - 展开态显示标题/标签；两个开关：
      - 实时监测自动化：`data-testid="sidebar-toggle-realtime"`，label/aria-label zh `实时监测自动化` / en `Realtime Watch Automation`，`role="switch"`（或 checkbox）`aria-checked` 绑定 `settings.realtimeAutomationEnabled`，切换调用 `updateSettings({ realtimeAutomationEnabled: checked })`。
      - 定时自动化：`data-testid="sidebar-toggle-scheduled"`，label/aria-label zh `定时自动化` / en `Scheduled Automation`，绑定 `settings.scheduledAutomationEnabled`，切换调用 `updateSettings({ scheduledAutomationEnabled: checked })`。
    - 分布调节：`<input type="range" min="15" max="60" step="1" data-testid="sidebar-automation-distribution" aria-label={t('sidebar.automationDistribution')} value={ratio} onChange=...>`；展开态显示 `分布`（en `Distribution`）与 `${ratio}%`；`ratio` 状态默认 `35`，clamp 15..60，持久化 localStorage key `repo-watch-sidebar-automation`，格式 `{"ratio":35}`（容错解析，非法回落 35；不写入 `repo-watch-settings`）。
    - aside 设置 CSS 变量 `--sidebar-automation-ratio: ${ratio}%`；`sidebar.module.css`：`.nav { min-height: 0; overflow-y: auto; }`、`.automationPanel { flex: 0 0 var(--sidebar-automation-ratio, 35%); min-height: 0; overflow-y: auto; ... }`；折叠态（`data-collapsed="true"`）隐藏文本与滑块，仅保留两个紧凑开关（aria-label 保留，仍可点击），面板高度自适应（`flex: 0 0 auto`）。
    - 开关/滑块样式复用现有 token；既有侧边栏测试（`sidebar.test.tsx` 等）不改且通过。
- `Settings.tsx`：
  - 新增「同步」区块（`section aria-label={t('settings.syncTitle')}`，h2 zh `同步` / en `Sync`），放在「通知」之后或「快捷键」之前：
    - 字段 label zh `同步间隔` / en `Sync interval`，`<select id="page-settings-sync-interval">`，选项：
      - `60000`：`1 分钟` / `1 minute`
      - `180000`：`3 分钟（默认）` / `3 minutes (default)`
      - `300000`：`5 分钟` / `5 minutes`
      - `600000`：`10 分钟` / `10 minutes`
    - value 绑定 `useAutomationSettings().settings.syncIntervalMs`，onChange 调用 `updateSettings({ syncIntervalMs: Number(value) as SyncIntervalMs })`；
    - 说明文字：云端仓库轮询间隔（默认 3 分钟）；本地 fs 实时监听与 git 轮询 30s 不受影响（en 对应）。
  - 既有 4 个区块（外观与布局 / 通知 / 快捷键 / 关于与数据）与文案保持不变；新增第 5 个「同步」区块不影响既有测试：`settingsPage.test.tsx` 仅逐一断言这 4 个 h2 存在（不断言 h2 数量/总数），且不检查「同步」相关内容，因此该测试文件保持原样即可通过（不得修改既有测试文件）；i18n 中英键补齐。

#### 3.7.3 Tasks 页面两类自动化与 watch 表单
- 顶部增加类型页签（`role="group"`）：
  - `data-testid="task-kind-schedule"` 文案 zh `定时自动化` / en `Scheduled Automation`，`aria-pressed`；
  - `data-testid="task-kind-watch"` 文案 zh `实时监测自动化` / en `Realtime Watch Automation`，`aria-pressed`；
  - 默认选中 `schedule`（保证既有 `tasks.test.tsx` 原样通过）；列表、统计（console-stat-*）、状态筛选（task-filter-*）只作用于当前类型任务（`(task.type ?? 'schedule') === kind`）；切换页签重置/保留筛选按实现但不得影响既有 schedule 默认视图。
- 新建/编辑表单：
  - 新增 `任务类型`（label `任务类型` / en `Task Type`）select（值 `schedule`/`watch`，默认当前页签类型）。
  - `schedule` 类型保持既有字段与行为：模板、Cron 表达式、预设、预览、Prompt；既有测试断言全部不变。
  - `watch` 类型显示：`匹配模式` 输入（`data-testid="watch-pattern-input"`，placeholder 例 `meetings/**/*.md`）、`触发动作` 复选组（add/modify/rename，默认 add+modify；`data-testid="watch-action-add"` / `watch-action-modify` / `watch-action-rename`）、Prompt（`data-testid="watch-prompt-input"`，label `Prompt` 保持），并显示占位符提示 `支持 {{file}} {{fileName}} {{repo}} {{date}}`；不显示模板/Cron/预览。
  - watch 校验：`watchPattern` 去空白为空或未选任何动作时禁用「创建任务/保存修改」并显示错误（`data-testid="watch-pattern-error"` 等）；既有 cron 校验行为不变。
  - 提交：创建 schedule 保持既有 body（可带 `type:'schedule'`）；watch 提交 `{ type:'watch', name, repoId, agent, prompt, watchPattern, watchActions }`；编辑 watch PATCH `{ name, agent, prompt, watchPattern, watchActions }`（repo 仍禁用）。
- 卡片：
  - 复用既有 `task-card-${id}`、`task-state-badge-${id}`、`task-next-run-${id}`、`task-last-run-${id}`、`task-toggle-*`、`task-run-*`、`task-archive-*`、`task-edit-*`、`task-delete-*`、`task-runs-*` 等 testid 与操作。
  - watch 卡片显示 `匹配：<watchPattern>`（en `Match: ...`）、`触发动作：新增/修改/重命名`（en Add/Modify/Rename）、`类型：实时监测自动化`（或等价徽标）；`task-next-run-*` 对 watch 显示 `实时监测`（en `Realtime watch`）或 `—`；`周期：...` 仅 schedule 卡片显示（既有 schedule 断言不变）。
- 运行记录/详情：`TRIGGER_LABELS` 增加 `watch: '实时监测'`（en `Watch`），`RunDetail` 与运行记录显示触发方式 `watch` 对应文案；既有 schedule/manual 显示不变。

#### 3.7.4 fakeTransport 扩展
- `FakeTransportOptions` 新增可选：`automationSettings?: AutomationSettings`、`automationSettingsError?: CloudReposErrorOption`；内部保存可变的 automation settings（默认 `DEFAULT_AUTOMATION_SETTINGS`）。
- 路由：
  - `GET /api/automation/settings`：若 error 选项存在返回该错误；否则 200 当前 settings。
  - `PATCH /api/automation/settings`：error 选项存在返回错误；校验 body 至少一个字段、布尔类型、`syncIntervalMs ∈ {60000,180000,300000,600000}`，非法 → 400 `VALIDATION_FAILED`；合并并返回 200 新 settings。
  - `GET /api/tasks`：支持 `type` query 过滤（不传返回全部，保持既有）；`POST /api/tasks`：支持 `type`/`watchPattern`/`watchActions`（watch 需非空 watchPattern，否则 400 VALIDATION_FAILED；watch 创建 `cron:''`、`nextRunAt:null`、`watchActions` 默认 `['add','modify']`；schedule 保持既有 cron 校验/nextRunAt 逻辑）；`PATCH /api/tasks/:id`：支持 watchPattern/watchActions 更新（watch 任务拒绝 cron、schedule 拒绝 watchPattern/watchActions → 400），nextRunAt 规则保持既有。
  - 既有 fake 路由与默认行为不变（默认 `/api/automation/settings` 返回 200 默认设置，避免 routing/starPrompt 等既有测试受影响）。

#### 3.7.5 i18n 与文档
- `frontend/src/i18n/messages.ts` 新增全部 zh/en 文案键（两类自动化页签、watch 表单/卡片/校验/占位符提示、侧边栏开关/分布/标题、设置同步区块/选项/说明、trigger watch 等），键集合保持对齐、值非空；zh 既有文案不变；英文无 CJK。
- `format.ts` 的 `TRIGGER_LABELS` 增加 `watch`（zh `实时监测` / en `Watch`）。
- `README.md` / `README.en.md`：监控引擎云端轮询描述改为默认 **3min**（可调 1min / 3min / 5min / 10min，保留 `5min` 与 `30s` 字面以兼容 `readme.test.ts`）；Web 功能补充「实时监测自动化（按仓库/文件 glob/触发动作自动运行智能体，支持 `{{file}}`/`{{fileName}}` 占位符；会议转写→会议纪要示例）」、「侧边栏下半部分两类自动化开关与分布滑块」、「设置→同步间隔」；API 补充 `GET/PATCH /api/automation/settings` 与 tasks 新字段；保留 `readme.test.ts` 必含字符串。
- `Manual.tsx` / `ManualEn.tsx`：保留 9 个 h2 逐字/顺序/锚点/单 h1/无 main/既有断言（含 `30s`、`5min` 字面）；在功能说明/存储/CLI/安全/快速上手相应处补充两类自动化、侧边栏开关与分布、同步 3 分钟可调、`GET/PATCH /api/automation/settings`、watch 任务字段与占位符；zh/en 同步；`manualEn` 正文无 CJK。
- Release 更新（opencode 验收时执行）：`gh release edit v1.0.0` 中英双语追加 Phase 16 说明（两类自动化、侧边栏开关/分布、3 分钟默认同步可调）。

---

## 4. 测试计划

### 轨道 A（pi）
- `backend/test/watchAutomation.test.ts`（新增）：
  1. `matchWatchPattern`：`meetings/**/*.md` 匹配 `meetings/a.md`、`meetings/2026/01/a.md`；不匹配 `meetings/a.txt`、`other/a.md`；`meetings/*.md` 不匹配深层；`**/*.txt` 匹配根与深层；`?`、大小写、空 pattern 用例。
  2. `TaskWatchEngine`：在临时 home 用 FakeChild 注入 TaskRunner（参考 `taskScheduler.test.ts` 模式）：
     - 创建 watch 任务（repoId、pattern `meetings/**/*.md`、actions `['add']`、agent、prompt 含 `{{file}}`/`{{fileName}}`/`{{repo}}`/`{{date}}`）；向 `EventStore.append` 写匹配的 `file add` 事件 → 自动启动一次 run（trigger `'watch'`），spawn 收到的 prompt 中 `{{file}}`=相对路径、`{{fileName}}`=basename、`{{repo}}`=仓库名、`{{date}}`=本地日期；run 成功后自动 commit（复用既有 runner 语义）；
     - 不匹配 pattern / 不匹配 action / schedule 任务 / archived / disabled 任务 / 非 file 事件 → 不触发；
     - `enabled: () => false` → 不触发；
     - 冷却：同 task+filePath 在 cooldownMs 内第二次事件不触发，超过后可再次触发；
     - 正在运行（runner.isRunning 为 true）时匹配事件静默跳过（不新增 run/事件）；
     - 仓库不可用（归档/路径不存在）→ 记录 skipped `REPO_UNAVAILABLE`（trigger 'watch'）；
     - `start()` 订阅、`stop()` 取消订阅（stop 后再写事件不触发）。
  3. 任务 API watch 扩展：`POST /api/tasks` watch 创建 201（type watch、cron ''、nextRunAt null、watchPattern、默认 actions `['add','modify']`）；缺 watchPattern → 400；schedule 缺 cron → 400；`GET /api/tasks?type=watch|schedule` 过滤；`PATCH` watch 更新 pattern/actions、watch 传 cron → 400、schedule 传 watchPattern → 400、既有 schedule PATCH 行为不回归；`POST /api/tasks/:id/run` watch 手动运行 202 且 trigger manual；watch 运行记录/详情/取消可用；`DELETE` 可用；DB 迁移（旧 tasks 表无新列时启动后自动补列，旧任务 type='schedule'）。
- `backend/test/automationSettings.test.ts`（新增）：
  1. `AutomationSettingsStore` 默认值（true/true/180000）、update 持久化/读取、非法存储值逐字段回落。
  2. `GET /api/automation/settings` 默认 200；`PATCH` 无 Origin → 403；非法 body（空、syncIntervalMs 120000、类型错）→ 400 `VALIDATION_FAILED`；合法 PATCH 更新并持久化（重建 server/store 后仍生效）；`onAutomationSettingsChanged` 回调被调用。
  3. `TaskScheduler` 门控：`enabled: () => false` 时 tick 不触发 due 任务、不推进 nextRunAt、不产生 skipped/run/事件；恢复 true 后正常触发。
  4. `CloudPoller` 动态间隔：`getIntervalMs` 变化后 `reschedule()` 按新间隔排程（用 fake timers/now 验证下一次 poll 时机，至少验证默认间隔为 180000 且 reschedule 清旧 timer）；daemon 接线测试：PATCH syncIntervalMs 触发 `rescheduleCloudPollers`（可通过 spy 或注入 fake poller 验证）。
  5. 既有 `cloudPoller.test.ts`/`cloudDaemon.test.ts`/`taskScheduler.test.ts`/`taskApi.test.ts` 未修改且全过。
- `shared/test/api.test.ts` 追加 §3.1 用例。
- 自测（PATH=/Users/oscar/.nvm/versions/node/v26.15.1/bin:$PATH）：`cd shared && npm run typecheck && npm run lint && npm run build && npm test`；`cd backend && npm run typecheck && npm run lint && npm run build && npm test`（6500 daemon 占用时 cli.test EADDRINUSE 需在报告说明；验收时 opencode 停 daemon 后全量通过）。

### 轨道 B（codebuddy）
- `frontend/test/watchAutomation.test.tsx`（新增）：
  1. Tasks 页面（fakeTransport 预置 schedule + watch 任务）：默认 `task-kind-schedule` aria-pressed=true，显示 schedule 卡片、隐藏 watch 卡片；点击 `task-kind-watch` 后显示 watch 卡片（含 `匹配：meetings/**/*.md`、触发动作、类型徽标、运行/编辑/删除按钮），隐藏 schedule 卡片；统计/筛选按当前类型计算。
  2. 新建 watch 任务：点击新建任务 → 选择任务类型 watch → 出现匹配模式/触发动作/Prompt，模板与 Cron 隐藏；空 pattern 时提交禁用并显示错误；填写 `meetings/**/*.md`、勾选 add+modify、选择智能体、填写含 `{{file}}` 的 Prompt、任务名称 → 提交 POST body 含 `type:'watch'`、`watchPattern`、`watchActions`、无 cron 依赖；成功后 watch 列表出现新卡片。
  3. 编辑 watch 任务：预填 pattern/actions/prompt；修改后 PATCH body 正确；repo 禁用。
  4. watch 运行记录显示触发方式 `实时监测`（含 run 记录 fixture trigger `'watch'`）。
  5. 既有 schedule 新建/编辑/筛选/运行/删除等（tasks.test.tsx 原样通过）。
- `frontend/test/automationPanel.test.tsx`（新增）：
  1. Sidebar（带 `AutomationSettingsProvider` + fakeTransport）：`sidebar-automation-panel` 在 nav 之后/折叠按钮之前；`sidebar-toggle-realtime` / `sidebar-toggle-scheduled` 默认 checked（aria-checked=true）；点击实时开关 → PATCH `/api/automation/settings` body `{realtimeAutomationEnabled:false}`，开关状态更新；点击定时开关同理；PATCH 失败（automationSettingsError）时状态保持并显示/不崩溃。
  2. 分布滑块：默认值 35，aria-label 分布；改为 50 → aside CSS 变量 `--sidebar-automation-ratio: 50%`、localStorage `repo-watch-sidebar-automation` 为 `{"ratio":50}` 且 `repo-watch-settings` 不含 ratio；重新渲染恢复 50；非法存储值回落 35；折叠态滑块隐藏、开关仍可访问。
  3. Settings 页（带 AutomationSettingsProvider + fakeTransport）：出现「同步」区块与「同步间隔」select，默认 180000；选择 60000/300000/600000 → PATCH `/api/automation/settings` body `{syncIntervalMs: ...}` 并保持新值；既有 4 区块保持不变，`settingsPage.test.tsx` 原样通过（该测试仅逐一断言既有 4 个 h2 存在，不断言 h2 数量；新增第 5 个「同步」区块不影响其断言）。
  4. 英文模式（预置 `repo-watch-language='en'`）：侧边栏开关/分布/设置同步区块英文且无 CJK。
- 既有测试全部未修改且通过（含 `tasks.test.tsx`/`sidebar.test.tsx`/`settingsPage.test.tsx`/`settings.test.tsx`/`i18n.test.tsx`/`routing.test.tsx`/`starPrompt.test.tsx`/`noRealNetwork.test.tsx`/`manual.test.tsx`/`manualEn.test.tsx`）；`backend/test/readme.test.ts` 通过。
- 自测：`cd frontend && npm run typecheck && npm run lint && npm run build && npm test`；`shasum -a 256 -c scripts/test.sh.sha256`。

### 全量验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` → `bash scripts/test.sh` RESULT: PASS。
2. `cd e2e && npx playwright test` → 6 passed（e2e 不改）。
3. 重启 daemon → 真实 API 冒烟：
   - `GET /api/automation/settings` → 200 默认 `{realtimeAutomationEnabled:true, scheduledAutomationEnabled:true, syncIntervalMs:180000}`；
   - `PATCH /api/automation/settings` 无 Origin → 403；带 Origin `{syncIntervalMs:60000}` → 200 且 GET 反映；非法 `syncIntervalMs:12345` → 400；恢复 `{syncIntervalMs:180000}`；
   - 创建/列出/删除 watch 任务（真实 local 仓库）→ 201/GET type=watch/PATCH/DELETE；检查 tasks 表新列与 settings 表（sqlite3）。
   - 真实文件触发：对测试仓库注册本地仓库 → 创建 watch 任务（pattern 匹配测试文件、agent 选择本机可用智能体或使用测试路径）→ 写入匹配文件 → 运行记录出现 trigger=watch（如本机无可用智能体则记录 skipped 并说明；正向由后端测试覆盖）。
4. 浏览器走查：`/automation/console` 出现「定时自动化」「实时监测自动化」页签并可切换，新建任务表单可切换类型看到 watch 字段；侧边栏下半部分出现两个开关与分布滑块，切换开关后刷新保持（后端 settings），拖动分布后侧边栏比例变化并持久化；`/settings` 出现「同步」区块与「同步间隔」默认 3 分钟，改为 1 分钟保存后刷新保持，恢复 3 分钟；切 English 后新 UI 英文无中文；恢复浏览器 zh 与 `/`；无控制台错误。
5. 更新 README/Manual 已由轨道 B 完成；`gh release edit v1.0.0` 追加中英双语 Phase 16 说明；写 `docs/acceptance-phase-16.md`；commit + push；发送 `[DONE]`。

---

## 5. 退出标准

1. §3.1–§3.8 全部契约实现；既有任务调度/运行/日志/取消/通知语义不回归，既有测试文件与 e2e 原样通过。
2. 轨道 A：shared/backend typecheck/lint/build/test 全过；新增 `watchAutomation.test.ts`、`automationSettings.test.ts`、shared 追加用例全过。
3. 轨道 B：frontend typecheck/lint/build/test 全过；新增 `watchAutomation.test.tsx`、`automationPanel.test.tsx` 全过；既有测试不改且通过。
4. `bash scripts/test.sh` RESULT: PASS；e2e 6 passed；真实 API 冒烟与浏览器走查通过。
5. 文档：README/README.en/Manual/ManualEn 同步（保留 `readme.test.ts` 必含 `30s`/`5min` 等）；Release v1.0.0 中英双语更新；`docs/acceptance-phase-16.md` 落盘；commit + push。
6. 边界：`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json`、版本号 `1.0.0` 未改；零新依赖；DB 仅幂等新增 tasks 列与 settings 表；不破坏既有 `tasks`/`task_runs` 数据。

## 6. 非本阶段范围

- 不做文件内容全文匹配/正则匹配（仅 glob 路径匹配）；不做多文件批处理触发；不做 watch 任务专属模板（内置模板保持 1 个）；不做自动化开关的按任务定时暂停计划；不做实时自动化历史单独页面（复用任务运行记录/运行详情）；不改本地 fs 实时监听与 git 轮询 30s；不升版本/不打新 tag。

## 7. 协调点

- spec 连续 3 次 PASS 后，opencode 同时 dispatch 轨道 A（pi）与轨道 B（codebuddy），契约交汇点为 `shared/src/task.ts` 的 `TaskType`/`WatchAction`/`TaskRunTrigger`/`Task` 新字段/`AutomationSettings`、`GET/PATCH /api/automation/settings` 与任务 API 新字段。
- pi 先落 `shared/src/task.ts` 并 `cd shared && npm run build` 生成 `shared/dist/index.d.ts` 后邮件通知 opencode/codebuddy；codebuddy 用 `../types` 引用，若并行初期未见新类型先实现不依赖新类型的 UI/样式/测试骨架，待 shared 构建后接入，禁止修改 `shared/**`。
- 两轨各自向 codex 提交 `[DEV-DONE]`，各自连续 3 次 PASS（FAIL 清零）；均 3/3 后 opencode 执行全量验收（含 Release 更新）、提交、推送与 `[DONE]`。
