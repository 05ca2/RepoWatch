# Repo Watch — Phase 10b Spec v2：自动化任务（内置调度器 + 白名单本地 CLI 智能体）

> 状态：v2（已吸收 codex 第 1 轮 FAIL 全部阻塞项【1】–【8】+ 非阻塞建议），待 codex 重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：grill-with-docs 需求拷问（2026-12-28 完成）+ Phase 0 契约 + Phase 10a（云端镜像）
> 产出方：pi（后端，轨道 A）+ codebuddy（前端，轨道 B）——并行
> 审核者：codex
> v2 变更摘要：① spawn error/ENOENT 捕获 + AGENT_NOT_FOUND + `/api/tasks/agents` 可用性探测；② 全部 CLI 统一 `--` 终止符 + 前导 `-` prompt 测试；③ 调度器所有权定死（runDaemon 构造并 start/stop，createServer 不启停）+ 构造参数/注入缝写全；④ 轨道 B 补 format.ts/RepoDetail.tsx/EventItem.tsx 穷尽映射；⑤ 删除运行中任务/stop/崩溃恢复/孤儿进程策略 + pgid 持久化定死；⑥ 前端类型以 shared 为单一事实来源；⑦ PATCH 不因仓库归档受阻；⑧ cron 合法无解统一返回 []；非阻塞全采纳（git status --porcelain 边界、templates 笔误、信任边界声明）。

---

## 1. 背景与目标

用户需要「定时让本地 CLI 智能体干活」：例如每天 8:00 让智能体爬取 AI 资讯并写入仓库，执行成功后自动 commit。

方案（用户已定）：
- Repo Watch 内置调度器（cron 输入 + 常用预设 + 下次执行预览；可视化拖拽后续迭代，本阶段不做）。
- 白名单本地 CLI 智能体（只能从固定白名单选，**不允许任意 shell 命令**）。
- 用户可写 prompt 模板；内置「AI 资讯爬取」模板（产出 `news/YYYY-MM-DD.md`），也可从零自写。
- 单次执行超时 **30 分钟**强杀；cron 到点上次仍未完成 → 本次 **跳过（skipped）** 并记事件，不排队。
- 执行成功（exit 0）后自动 `git add -A && git commit` 到目标仓库（不 push）。
- 新增「自动化任务」页面 + 事件流 `category: "task"`。
- 爬虫/搜索由智能体自理（Repo Watch 不内置爬虫）。

## 2. 交付物

### 轨道 A（pi，`backend/` + `shared/`）
```
shared/src/
├── task.ts        # Task / TaskRun / TaskTemplate / TaskAgentInfo / Create/Update body zod schema
├── event.ts       # 新增 category "task"、action "task_run"、source "task-scheduler"、detail
└── index.ts       # 导出 task.ts
backend/src/
├── tasks/
│   ├── cron.ts            # 5 字段 cron 解析 / 校验 / nextRuns（纯函数）
│   ├── agentRegistry.ts   # 白名单智能体调用参数 + PATH 可用性探测（不执行）
│   ├── templates.ts       # 内置模板（ai-news）
│   ├── taskStore.ts       # SQLite 持久化（tasks / task_runs 表，含 pid/pgid）
│   ├── taskRunner.ts      # spawn 智能体、兜住 error 事件、超时杀进程组、日志、自动 git commit
│   └── scheduler.ts       # 到期判定、skipped、nextRunAt 推进、启动恢复、stop 清理
├── store/db.ts            # 新增 tasks / task_runs 表与 CRUD 方法
├── http/server.ts         # 任务 API 路由 + HttpServices 注入 TaskStore/TaskRunner/TaskScheduler
├── daemon.ts              # runDaemon 构造 TaskStore/TaskRunner/TaskScheduler，传入 createServer，启动/停止
└── test/                  # cron / scheduler / runner / task API 单测
```
### 轨道 B（codebuddy，`frontend/`）
```
frontend/src/
├── pages/Tasks.tsx             # 「自动化任务」页面（列表 + 新建/编辑 + 运行记录）
├── api/endpoints.ts            # 任务 CRUD / 模板 / agents / cron 预览 / 立即运行 / runs
├── types/index.ts              # 只 re-export shared 类型（禁止重复定义 Task/TaskRun/TaskTemplate）
├── App.tsx + components/Sidebar.tsx  # 路由 /tasks + 侧边栏「自动化任务」
├── utils/format.ts             # ACTION_LABELS/CATEGORY_LABELS/EVENT_ACTIONS 补 task_run/task
├── utils/eventMeta.ts          # EventTone 补 'task'；ACTION_TONE/ACTION_ICON 补 task_run
├── pages/RepoDetail.tsx        # 分类筛选下拉新增「任务」(CATEGORY_LABELS.task)
├── components/EventItem.tsx    # renderDetail case 'task_run'（任务名/状态/exitCode/短 sha）
├── components/EventList.tsx（如分类 chips 需补）
├── styles/tasks.module.css
└── test/tasks.test.tsx         # 页面交互 + cron 预览 + 模板套用 + task 事件渲染/筛选
```

## 3. 数据模型与契约（定死）

### 3.1 共享 schema（`shared/src/task.ts`，`shared/src/event.ts`）

```ts
AgentIdSchema = z.enum(['pi', 'codebuddy', 'codex', 'claude', 'opencode'])
TaskRunStatusSchema = z.enum(['running', 'success', 'failed', 'timeout', 'skipped'])

TaskSchema = {
  id: uuid, name: string(1..100), repoId: uuid,
  agent: AgentIdSchema, prompt: string(1..10000),
  cron: string(1..100), templateId: string | null,
  enabled: boolean, createdAt: datetime, updatedAt: datetime,
  nextRunAt: datetime | null,
}

TaskRunSchema = {
  id: uuid, taskId: uuid, trigger: 'schedule' | 'manual',
  status: TaskRunStatusSchema, startedAt: datetime, finishedAt: datetime | null,
  exitCode: number(int) | null, commitHash: sha40 | null,
  error: string | null, logTail: string,  // 最近 ≤2000 字符（日志文件最后部分）
}

TaskTemplateSchema = {
  id: string, name: string, description: string, prompt: string,
  suggestedCron: string, defaultAgent: AgentIdSchema,
}

TaskAgentInfoSchema = { id: AgentIdSchema, label: string, available: boolean }

CreateTaskBodySchema = {
  name: string(1..100), repoId: uuid, agent: AgentIdSchema,
  prompt: string(1..10000), cron: string(1..100),
  templateId: string | null（可选，默认 null）, enabled: boolean（可选，默认 true）,
}
UpdateTaskBodySchema = { name?, agent?, prompt?, cron?, enabled? }（全部可选，至少一项；不含 repoId）
```

事件扩展（`shared/src/event.ts`）：
- `EventCategorySchema` 增加 `'task'`；`EventSourceSchema` 增加 `'task-scheduler'`；`EventSchema.action` 枚举增加 `'task_run'`。
- `EventDetailSchema` 增加分支：
  ```ts
  z.object({
    action: z.literal('task_run'),
    taskId: z.string().uuid(), taskName: z.string(),
    runId: z.string().uuid(),
    status: z.enum(['success', 'failed', 'timeout', 'skipped']),
    commitHash: sha.nullable(), exitCode: z.number().int().nullable(),
  })
  ```
- 终态（success/failed/timeout/skipped）各 emit 一条事件，`repoId` = 任务目标仓库，`category: 'task'`，`action: 'task_run'`，`source: 'task-scheduler'`；`running` 不 emit。
- 既有 `EventSchema` 对 file/git/cloud 的校验逻辑不变；前端类型与 `format.ts`/`eventMeta.ts`/`EventItem.tsx`/`RepoDetail.tsx` 必须补齐（见 §4）。

### 3.2 持久化（`taskStore.ts` + `store/db.ts`）
- SQLite 表 `tasks`（id TEXT PK, name, repo_id, agent, prompt, cron, template_id, enabled INTEGER, created_at, updated_at, next_run_at）与 `task_runs`（id TEXT PK, task_id, trigger, status, started_at, finished_at, exit_code, commit_hash, error, log_path, **pid INTEGER, pgid INTEGER**）。
- 重启后任务与运行记录保留；启动恢复（`scheduler.start()` 内、首次 tick 前）：上次遗留 `status='running'` 的 run 一律改 `failed`（`error='DAEMON_RESTARTED'`，`finishedAt=now`，`exitCode=null`），不补发事件；**不自动 kill 持久化的旧 pgid**（pgid 可能已被系统复用，自动 kill 有误杀风险）——明确记录残留进程策略：崩溃残留进程不自动清理，优雅停止/删除任务时必 kill 活动进程组。
- 日志文件：`<controlRoot>/task-logs/<runId>.log`（0600），API 返回的最后 ≤2000 字符为 `logTail`。
- 删除任务：kill 活动进程组（见 §3.5），然后删除 task 与其 runs 记录。

### 3.3 Cron 语义（`cron.ts`，纯函数、无新依赖）
- 5 字段：`分(0-59) 时(0-23) 日(1-31) 月(1-12) 周(0-7，0 和 7 都是周日)`。
- 支持：`*`、`*/n`、`a-b`、`a-b/n`、`a/n`（等价 a-最大值/n）、逗号列表 `a,b,c`。
- 日与周同时受限（都非 `*` 且非 `*/...`）时按标准 cron **OR** 语义；其余 AND 语义。
- 非法输入（字段数≠5、越界、n=0、字符非法、无法解析）→ `parseCron` 抛错；API 返回 `400 { error.code: 'VALIDATION_FAILED' }`。
- 时区：服务器本地时区（`Date` 本地时间）；`nextRuns(cron, after, count)` 返回严格大于 `after` 的最多 `count` 个 ISO 时间，按升序。
- **合法但无解**（如 `0 0 31 2 *` 在 5 年搜索窗口内无匹配）：**返回 `[]`，不抛错、不挂死**；只有非法语法才抛错/400。`POST /api/tasks` 遇到合法无解 cron 允许创建，`nextRunAt=null`（手动运行仍可用）。
- 预设（前端展示）：`0 8 * * *` 每天 8:00、`0 * * * *` 每小时整点、`*/5 * * * *` 每 5 分钟、`0 9 * * 1-5` 工作日 9:00。

### 3.4 智能体白名单（`agentRegistry.ts`）
只允许固定映射（**无任意命令/无 shell**，`spawn(bin, args, { shell: false })`，prompt 作为独立 argv 元素原样传递）。**所有 CLI 统一使用 `--` 选项终止符**（本机已实测 pi/codebuddy/codex/opencode 把 `-- --help` 当作 prompt 数据；claude 未安装，标准 Claude Code 支持 `--`）：

| id | label | 命令与参数（非交互） |
| --- | --- | --- |
| pi | pi | `pi --print --no-session -- <prompt>` |
| codebuddy | CodeBuddy | `codebuddy -p --dangerously-skip-permissions -- <prompt>` |
| codex | Codex | `codex exec --dangerously-bypass-approvals-and-sandbox -- <prompt>` |
| claude | Claude | `claude -p --dangerously-skip-permissions -- <prompt>` |
| opencode | OpenCode | `opencode run -- <prompt>` |

- **可用性探测**（不执行 CLI）：`isAgentAvailable(id)` 按 `PATH` 各目录检查可执行文件存在且 X_OK；`GET /api/tasks/agents` 返回 `TaskAgentInfo[]`（`available` 反映本机是否安装，如当前 `claude` 为 false）。
- 环境变量：继承当前 env，并加 `REPO_WATCH_TASK_ID`、`REPO_WATCH_RUN_ID`、`REPO_WATCH_REPO_PATH`、`GIT_TERMINAL_PROMPT=0`、`CI=1`。
- cwd = 目标仓库根（local repo 的 `repo.path`）。
- `stdin` ignore；stdout/stderr 追加写入 run 日志文件。
- 占位符替换（运行开始时，在传 prompt 给 agent 前）：`{{date}}` → 本地日期 `YYYY-MM-DD`；`{{repo}}` → 仓库名。存储的 prompt 保留占位符原文。

### 3.5 执行管线（`taskRunner.ts` + `scheduler.ts`）
- 调度 tick 间隔 15s（`tickMs` 可注入）；每个 tick 检查 `enabled && nextRunAt && nextRunAt <= now` 的任务。
- **到期且该任务已有 running run** → 新增 run：`trigger='schedule'`, `status='skipped'`, `startedAt=now`, `finishedAt=now`, `error='PREVIOUS_RUN_IN_PROGRESS'`，emit task_run skipped 事件，`nextRunAt` 推进到 `now` 之后的下一次；**不启动进程**。
- **到期且空闲** → 创建 run `status='running'`, `trigger='schedule'`；异步启动进程；`nextRunAt` 立即推进到 `now` 之后的下一次。
- **手动运行** `POST /api/tasks/:id/run`：若该任务正在跑 → `409 TASK_RUNNING`；否则创建 `trigger='manual'` running run 并异步执行，返回 `202 { runId }`；不修改 `nextRunAt`。
- **spawn 失败（ENOENT/EACCES 等）**：必须监听子进程 `error` 事件（不监听会导致 daemon 崩溃）。`ENOENT` → `status='failed'`, `error='AGENT_NOT_FOUND'`, `exitCode=null`, `finishedAt=now`, emit failed 事件；其他 spawn error → `status='failed'`, `error='SPAWN_FAILED'`, `exitCode=null`；绝不崩溃、绝不残留 running。注意成功 spawn 后 `pid` 才存在，pid>0 才允许 `kill(-pid)`。
- **超时**：单次 30 分钟（`timeoutMs=1_800_000`，测试可注入）：`spawn` 用独立进程组（`detached: true`），成功 spawn 后记录 `pid=child.pid`、`pgid=child.pid`；超时先 `kill(-pgid, 'SIGTERM')`，5s 后仍存活则 `SIGKILL`；run 记 `status='timeout'`, `error='TIMEOUT'`，emit 事件。
- **失败**：非 0 退出 → `status='failed'`, `exitCode`，`error='EXIT_CODE_<n>'`，emit 事件。
- **成功（exit 0）**：
  - 若仓库 `isGit=true`：在 `repo.path` 依次执行 `git add -A` 与（有暂存变更时）`git commit -m "chore(task): <task.name> — <YYYY-MM-DD HH:mm>"`（`GIT_TERMINAL_PROMPT=0`、60s 超时、参数数组）；无变更则不 commit；commit 成功记录 `commitHash=git rev-parse HEAD`。
  - commit 失败 → 该 run 记 `status='failed'`, `error='COMMIT_FAILED'`（保留 stderr 尾部进日志），emit failed 事件。
  - 仓库 `isGit=false`：跳过 commit，run 仍 `success`、`commitHash=null`。
  - 不执行 `git push`。
- **归档/缺失仓库**：创建任务时校验仓库存在、未归档、`type='local'`；调度时若仓库已归档或不存在 → 本次 run 记 `skipped`（`error='REPO_UNAVAILABLE'`）、emit skipped 事件，不启动进程。
- **运行中删除任务**：顺序固定：① 若该任务有活动进程组（pid>0），`kill(-pgid,'SIGTERM')` → 5s 后 `SIGKILL`；② 将当前 running run 置 `failed`（`error='TASK_DELETED'`，`finishedAt=now`），emit failed 事件（taskId/taskName 用删除前快照）；③ 删除该 task 的 runs 与 task 行；④ 子进程后续 `close`/`exit` 事件的 late handler 必须幂等：run 行已不存在或已终态 → 直接 return，不更新、不 emit、不抛错。接口返回 204。
- **手动停止/daemon 优雅退出**（`scheduler.stop()`）：停止 tick、kill 所有活动进程组（SIGTERM→5s→SIGKILL）、把活动 run 置 `failed`（`error='DAEMON_STOPPED'`，`finishedAt=now`）、emit failed 事件，然后等待相关 promise 收尾；`stop()` 幂等，`start()` 幂等（重复 start 不双跑 tick）。
- **注入缝与构造参数（定死）**：
  ```ts
  new TaskStore(database: AppDatabase)

  new TaskRunner({
    store: TaskStore, events: EventStore, registry: Registry,
    controlRoot: string,
    now?: () => Date,                  // 默认 () => new Date()
    timeoutMs?: number,                // 默认 1_800_000
    killGraceMs?: number,              // 默认 5_000
    spawnProcess?: (bin: string, args: string[], opts: {
      cwd: string; env: NodeJS.ProcessEnv; detached: boolean;
      stdio: ['ignore', 'pipe', 'pipe']; shell: false;
    }) => ChildProcessLike,            // 默认 child_process.spawn；测试可注入 fake emitter（含 error/close）
    execGit?: (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number })
      => Promise<{ exitCode: number | null; stdout: string; stderr: string }>,
    killProcessGroup?: (pgid: number, signal: NodeJS.Signals) => void, // 默认 process.kill(-pgid, signal)
  })

  new TaskScheduler({
    store: TaskStore, runner: TaskRunner, registry: Registry, events: EventStore,
    now?: () => Date, tickMs?: number, // 默认 15_000
  })
  // scheduler.start() 幂等：先做启动恢复（stale running → failed DAEMON_RESTARTED），再启动 tick
  // scheduler.stop() 幂等：停止 tick + 调 runner 取消全部活动 run（见上）
  ```
- **所有权与生命周期（定死，避免双启动/不启动）**：
  - **生产（`runDaemon`）拥有**：在 `runDaemon` 内构造 `taskStore = new TaskStore(service.database)`、`taskRunner = new TaskRunner({ store: taskStore, events: service.store, registry: service.registry, controlRoot: paths.root })`、`taskScheduler = new TaskScheduler({ store: taskStore, runner: taskRunner, registry: service.registry, events: service.store })`；通过 `createServer({ ..., taskStore, taskRunner, taskScheduler })` 注入。启动顺序：`await service.start()` → `createServer` 注入 → `listenServer` → `taskScheduler.start()`；停止顺序（`runDaemon` 的 `stop()`）：`await taskScheduler.stop()` → `await service.stop()`。
  - **`createServer` 不拥有启停**：`HttpServices` 增加可选 `taskStore?`、`taskRunner?`、`taskScheduler?`；未传时默认用 `new TaskStore(services.store.database)`、`new TaskRunner({ store, events: services.store, registry: services.registry, controlRoot: path.dirname(services.configFile) })`、`new TaskScheduler({...})` 仅用于路由（**永不自动 `start()`，也不注册 `onClose` 停止**）；测试显式注入并自行 `start()/stop()`。生产由 daemon 传入并启停，不存在双启动。
  - 停止 daemon 时 EventStore 仍打开（`service.stop()` 里才 flush/close），因此 `taskScheduler.stop()` 的 emit 事件能落盘。

### 3.6 HTTP API（全部挂既有 hostOriginGuard；POST/PATCH/DELETE 需浏览器 Origin）
- `GET /api/tasks`（可选 `?repoId=<uuid>`）→ `200 Task[]`（按 createdAt 升序）。
- `POST /api/tasks`（CreateTaskBodySchema）→ `201 Task`；校验 agent 白名单、cron 合法、repo 存在/未归档/local，否则 400/404/410/422；`nextRunAt = nextRuns(cron, now, 1)[0] ?? null`（enabled=false 或无解时为 null）。
- `PATCH /api/tasks/:id`（UpdateTaskBodySchema）→ `200 Task`；更新 `updatedAt`；cron/`enabled` 变化时重算 `nextRunAt`（禁用 → null）。**不重新校验仓库归档状态**（不含 repoId）：仓库归档后仍可改名/禁用/删除任务；仅手动运行会 410（见下）。
- `DELETE /api/tasks/:id` → `204`；不存在 404；运行中删除按 §3.5 顺序处理。
- `POST /api/tasks/:id/run` → `202 { runId }`；正在跑 → `409 TASK_RUNNING`；目标仓库已归档 → `410 REPO_ARCHIVED`；不存在/非 local → `404 REPO_NOT_FOUND` / `422 PATH_NOT_ALLOWED`。
- `GET /api/tasks/:id/runs?limit=20`（limit 1..100，默认 20）→ `200 TaskRun[]`（按 startedAt 降序，含 `logTail`）。
- `GET /api/tasks/templates` → `200 TaskTemplate[]`（内置 `ai-news`）。
- `GET /api/tasks/agents` → `200 TaskAgentInfo[]`（白名单 5 项 + 本机可用性，不执行 CLI）。
- `GET /api/tasks/cron/preview?cron=<c>&count=3`（count 1..10，默认 3）→ `200 { next: string[] }`；非法 cron → `400 VALIDATION_FAILED`；合法无解 → `200 { next: [] }`。

### 3.7 内置模板（`templates.ts`，定死）
```ts
{
  id: 'ai-news',
  name: '每日 AI 资讯',
  description: '每天让智能体抓取最新 AI 资讯，写入 news/YYYY-MM-DD.md',
  suggestedCron: '0 8 * * *',
  defaultAgent: 'pi',
  prompt: '你是 AI 资讯编辑。请联网搜索今天（{{date}}）最新的 AI 行业资讯（至少 5 条），把结果写入当前仓库的 news/{{date}}.md 文件（目录不存在则创建）。格式：# AI 资讯 {{date}}，每条包含标题、来源链接、一句话摘要。只创建或修改这个文件，不要改动其他文件。完成后结束。',
}
```
- `GET /api/tasks/templates` 返回该模板；前端选择模板时自动填充 prompt/cron/agent（用户可改），`templateId` 随创建提交。

### 3.8 安全约束与信任边界
- 只能执行白名单智能体，无自定义命令/参数入口；prompt 仅作为 argv 数据传递（统一 `--` 终止符），不拼 shell。
- 任务目标仓库必须是已注册的 local 仓库（路径来自 registry 的真实路径）；不写云端镜像/系统目录。
- 日志不含环境变量/Token；只记录 agent 输出与 git 错误尾部（不做 agent 输出内容审查，日志可能包含 agent 打印的敏感内容，仅在本地 UI 展示）。
- 自动 commit 只在目标仓库内 `git add -A` + `git commit`，**不 push**、不绕过仓库外路径。
- 任务 API 沿用 Origin/Host 守卫与 zod 校验；错误脱敏。
- **信任边界（明示）**：白名单 CLI 以本机用户完整权限运行（使用 `--dangerously-skip-permissions` / `--dangerously-bypass-approvals-and-sandbox`），prompt **不是沙箱**；用户应只调度可信 prompt 与可信仓库。本阶段不提供操作系统级隔离，后续可再迭代。

## 4. 前端契约（轨道 B）
- **路由/导航**：新增 `/tasks`「自动化任务」页面；侧边栏新增 NavLink（aria-label「自动化任务」，图标用 lucide `Clock`；折叠态仅图标）。
- **任务列表**：每张卡片显示名称、目标仓库、agent、cron 文案、下次执行时间（nextRunAt，null 显示「已禁用」/「无」）、上次运行状态（success/failed/timeout/skipped/running）、启用开关（PATCH enabled）、「立即运行」（POST run，运行中禁用/提示）、「编辑」、「删除」。
- **新建/编辑表单**：名称、目标仓库下拉（仅 local 未归档仓库）、agent 下拉（来自 `/api/tasks/agents`，不可用的标「未安装」并提示运行会失败 AGENT_NOT_FOUND；仍可选）、cron 输入 + 4 个预设按钮、**下次执行预览**（输入变化防抖调 `/api/tasks/cron/preview?cron=&count=3`，显示 3 个本地时间；非法 cron 显示错误且不提交）、模板下拉（「从零自写」/「每日 AI 资讯」；选模板自动填 prompt/cron/agent）、prompt 文本域；提交调用 POST/PATCH，错误映射到表单提示。
- **运行记录**：选中任务显示最近 runs（状态徽标、触发方式、时间、exitCode、commitHash 短 sha、error、logTail 可折叠/`<pre>` 展示）。
- **事件流**：`format.ts` 的 `ACTION_LABELS` 补 `task_run: '任务执行'`、`CATEGORY_LABELS` 补 `task: '任务'`、`EVENT_ACTIONS` 补 `'task_run'`（穷尽 Record 必须补齐否则 typecheck 失败）；`eventMeta.ts` 的 `EventTone` 增加 `'task'`，`ACTION_TONE.task_run='task'`，`ACTION_ICON.task_run` 选 lucide 图标（如 `Clock`/`Bot`）；`EventItem.tsx` 的 `renderDetail` 增加 `case 'task_run'`：显示任务名、状态（成功/失败/超时/已跳过）、exitCode（非 null）、commit 短 sha（非 null）；`RepoDetail.tsx` 分类筛选下拉新增 `<option value="task">{CATEGORY_LABELS.task}</option>`；如 `EventList.tsx` 有分类 chips 同步补。
- **约束**：纯前端、零新依赖、不改 backend/shared；不删既有测试（frontend ≥ 106 + 新增）。
- **类型单一事实来源**：前端 `types/index.ts` 已 `export type * from '@repo-watch/shared'`；**最终代码不得保留前端本地重复的 Task/TaskRun/TaskTemplate 定义**（并行开发期可临时本地定义，但合并前必须改为 shared 导入/再导出，[DEV-DONE] 前自检无同名重复）。

## 5. 退出标准（可测）

1. **Cron 单测**（`backend/test/cron.test.ts`）：合法/非法（字段数/越界/step=0/非法字符）、`*/n`、列表、范围、日/周 OR、周 0 与 7、`0 0 31 2 *` 合法且 `nextRuns` 返回 `[]` 不挂死、`nextRuns` 严格大于注入 now 且升序；预设 `0 8 * * *` 在 now=2026-12-29T07:00:00 本地时间下下一次为 08:00。
2. **任务 CRUD API**（`backend/test/taskApi.test.ts`，临时 home + 注入 scheduler）：POST 201 / 校验失败 400（坏 agent、坏 cron、空 prompt）/ repo 404 / 云端 repo 422 / 归档 repo 410 / 合法无解 cron 201 且 nextRunAt=null；PATCH 重算 nextRunAt（含 enabled=false→null）且**仓库归档后 PATCH 仍 200**；DELETE 204→后再取 404；列表按 createdAt 升序；`GET /api/tasks/templates`；`GET /api/tasks/agents` 含 5 项且 claude.available 如实；`cron/preview` 非法 400、无解 200 `{next:[]}`；POST 无 Origin → 403。
3. **调度执行（注入 spawn）**（`backend/test/taskScheduler.test.ts`）：到期任务 spawn 1 次，cwd=repo.path，args 为 `[...prefix, '--', prompt]`（`shell` 为 false），prompt 含 `- 今日资讯` / `--help` 等前导 `-` 时仍位于 `--` 之后作为数据；占位符 `{{date}}/{{repo}}` 替换；run 从 running → success；`nextRunAt` 推进；`GET runs` 返回该 run + logTail（日志文件内容尾部）。
4. **重叠跳过**：第一次 run 仍在 running 时下一次到期 → 新 run `skipped`（error `PREVIOUS_RUN_IN_PROGRESS`）、spawn 计数仍为 1、emit task_run skipped 事件。
5. **超时 + spawn 失败**：注入永不退出的 spawn + 短 `timeoutMs`/`killGraceMs` → 断言 `killProcessGroup` 收到 SIGTERM 与（未退出时）SIGKILL、run `timeout`、emit timeout 事件；注入 spawn 发出 `error`（ENOENT）→ run `failed`、error `AGENT_NOT_FOUND`、exitCode=null、finishedAt 非空、emit failed 事件、进程不崩溃。
6. **失败与自动 commit**：注入 exit 1 → run `failed`、exitCode=1、emit failed 事件；真实临时 git 仓库 + 注入成功 spawn 写文件 → 自动 commit（`git log` 含 `chore(task):` 消息、run.commitHash=HEAD）；无变更不产生空 commit；非 git 目录 run success 且 commitHash=null；commit 失败 → failed `COMMIT_FAILED`。
7. **生命周期**：构造遗留 running run 调 `scheduler.start()` → 标记 failed `DAEMON_RESTARTED`（不 emit）；delete-while-running：kill 进程组 + run failed `TASK_DELETED` + emit failed + 行删除 + late close 幂等无二次更新/事件；`scheduler.stop()` kill 活动进程组 + 活动 run failed `DAEMON_STOPPED` + emit failed，且 stop/start 幂等。
8. **事件扩展**：task 事件通过 `EventStore.append` 校验并落 SQLite/SSE（`category=task` 查询命中）；既有 file/git/cloud 事件与查询测试不回归。
9. **前端**（`frontend/test/tasks.test.tsx`）：侧边栏/路由 `/tasks`、列表渲染、新建（模板填充 + cron 预览 + 非法 cron 提示 + 提交）、agent「未安装」提示、启用开关、立即运行、运行记录与 logTail、删除、task 事件文案/详情渲染、RepoDetail 分类筛选「任务」；`npm run build`/`typecheck`/`lint` 全过；frontend ≥ 106 + 新增、backend ≥ 133 + 新增，不删既有用例。
10. **整体**：`shasum -a 256 -c scripts/test.sh.sha256` OK；`bash scripts/test.sh` → `RESULT: PASS`；`cd e2e && npx playwright test` → 6 passed；边界：`git status --porcelain`（含未跟踪文件）仅允许 `shared/**`、`backend/**`、`frontend/**`、`docs/**`（`docs/specs/repo-watch-phase-10b.md`、`docs/acceptance-phase-10b.md` 可新增），`scripts/test.sh` 与 `e2e/**` 无改动（[DEV-DONE] 列全部改动文件）；前端最终无重复 Task 类型（与 shared 对齐）。
11. **阶段验收（opencode）**：真实 daemon 启动；创建本地临时 git 仓库并注册；创建任务（AI 资讯模板 + 本机可用白名单 CLI，cron 设为未来或手动触发）→ 立即运行 → 运行记录状态/事件流出现 `category: task`、日志可读；若成功则目标仓库出现 `news/YYYY-MM-DD.md` 且有 `chore(task):` commit（若本机 CLI 额度/网络失败，记录如实 failed 并验证失败链路）；下次执行预览正确；验收后停 daemon 释放 6500。

## 6. 非本阶段范围（禁止）
- 可视化拖拽 cron 编辑器（后续迭代）
- 任意自定义命令 / shell 脚本任务
- 云端仓库写入/推送（MVP 仅 local 仓库 auto-commit；不 `git push`）
- 多机/分布式调度、任务依赖编排、OS 级沙箱隔离
- 修改 `scripts/test.sh`、`e2e/**`

## 7. 协调点
- 双轨并行：pi（shared/backend：cron/agentRegistry/taskRunner/scheduler/API/event）与 codebuddy（frontend：/tasks 页面/API 封装/task 事件渲染/format+eventMeta+RepoDetail 映射）。契约交汇点 = §3.1 schema、§3.6 API、§3.7 templates；前端按本 spec 类型编码，不依赖后端实现先行（可用 mock/fakeTransport 测试）。
- **类型对齐**：轨道 A 落地 `shared/src/task.ts` 与 `event.ts` 后，轨道 B 必须从 `@repo-watch/shared` 导入/再导出（`frontend/src/types/index.ts` 已是 `export type * from '@repo-watch/shared'`）；最终代码不得残留重复本地类型；若并行期暂用本地类型，[DEV-DONE] 前必须删除并重新 typecheck 对齐。
- 各轨 `[DEV-DONE]` 给 codex 独立 3 连 PASS；双轨过审后 opencode 统一验收并落 `docs/acceptance-phase-10b.md`。
