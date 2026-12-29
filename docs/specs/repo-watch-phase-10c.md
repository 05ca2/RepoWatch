# Repo Watch — Phase 10c Spec v1：自动化导航重构（总控制台 + 智能体面板 + 归档）+ 仓库目录

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：用户 2026-12-29 新需求 + Phase 10b（已交付 9574062）+ Phase 0 契约
> 产出方：pi（轨道 A：`shared/` + `backend/`）+ codebuddy（轨道 B：`frontend/`）——并行
> 审核者：codex

> 用户原话要点：
> 1) 左侧边栏「自动化」可展开为两个分支：**总控制台**（原「自动化概览」改名替换，展示 **未激活 / 已激活 / 已归档** 三种自动化）与 **智能体面板**（检测本机已下载的 CLI agent；创建自动化时**只能选本机已安装并被检测到**的 agent）。
> 2) 新增单独的侧边栏按键 **仓库目录**：看到**所有仓库及其状态**，并可打开仓库详情页。

---

## 1. 背景与目标

Phase 10b 已交付内置 cron 调度器、白名单 CLI 智能体、`/tasks` 页面与 `category: "task"` 事件。本阶段按用户新反馈做导航与信息架构升级：

- 侧边栏「自动化」变成**可展开分组**，含两个子页面：
  - `/automation/console` **总控制台**（取代原「自动化任务」页与用户提到的「自动化概览」名称）：展示自动化统计（已激活 / 未激活 / 已归档）与状态筛选，保留 10b 全部任务操作，并新增**归档 / 取消归档**。
  - `/automation/agents` **智能体面板**：展示白名单 5 个 CLI 智能体在本机的检测结果（是否安装、可执行文件名、解析路径）；创建自动化**只能从已检测到（available=true）的 agent 中选择**。
- 新增顶层侧边栏入口 `/repos` **仓库目录**：展示本平台**所有仓库**（含已归档）及状态（活跃/已归档、watcher 状态、类型、同步时间、路径/远程地址），可点击进入既有 `/repos/:id` 详情页。既有 `/manage`「仓库管理」保留（注册/扫描/凭据/Webhook 管理）。
- 旧 `/tasks` 路由重定向到 `/automation/console`，旧书签不失效。

## 2. 交付物

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/task.ts              # Task + archived；UpdateTaskBody + archived；TaskAgentInfo + binary/path
backend/src/store/db.ts         # tasks 表新增 archived 列 + 旧库幂等迁移（PRAGMA table_info）
backend/src/tasks/taskStore.ts  # 读写 archived
backend/src/tasks/agentRegistry.ts # resolveAgentPath()（绝对路径/X_OK/文件校验）、listAgents() 增加 binary/path
backend/src/tasks/scheduler.ts  # tick 跳过 archived 任务
backend/src/http/server.ts      # POST/PATCH/run/agents 新规则与错误码（见 §3.5）
backend/test/                   # 扩展现有 cron/taskScheduler/taskApi 测试 + 迁移/agent 探测测试
```
### 轨道 B（codebuddy，`frontend/`）
```
frontend/src/components/Sidebar.tsx       # 自动化可展开分组（总控制台 + 智能体面板）+ 独立「仓库目录」入口
frontend/src/App.tsx                      # /automation/console、/automation/agents、/repos、/tasks 重定向
frontend/src/pages/Tasks.tsx              # 总控制台：统计/筛选/归档与取消归档/仅可用 agent 可选/未安装提示
frontend/src/pages/Agents.tsx（新增）     # 智能体面板
frontend/src/pages/RepoCatalog.tsx（新增）# 仓库目录（全部仓库 + 状态 + 详情链接）
frontend/src/api/endpoints.ts             # 复用/补齐任务与 agents API（无需新后端端点）
frontend/src/styles/                      # sidebar 分组/缩进、console、agents、repoCatalog 样式（沿用既有设计变量）
frontend/test/                            # 更新 sidebar/tasks 测试 + 新增 agents/repoCatalog 测试 + fakeTransport 对齐
frontend/src/types/index.ts               # 继续只 re-export shared（禁止重复定义 Task 等）
```

## 3. 数据模型与契约（定死）

### 3.1 共享 schema（`shared/src/task.ts`）

```ts
TaskSchema = {
  id: uuid, name: string(1..100), repoId: uuid,
  agent: AgentIdSchema, prompt: string(1..10000),
  cron: string(1..100), templateId: string | null,
  enabled: boolean,
  archived: boolean,                 // 新增：true = 已归档（软归档，非删除）
  createdAt: datetime, updatedAt: datetime,
  nextRunAt: datetime | null,
}

TaskAgentInfoSchema = {              // 扩展（保留 id/label/available）
  id: AgentIdSchema,
  label: string,
  binary: string,                    // 可执行文件名：pi / codebuddy / codex / claude / opencode
  path: string | null,               // 本机解析到的可执行文件绝对路径；未安装为 null
  available: boolean,                // 恒等于 path !== null
}

UpdateTaskBodySchema = {
  name?, agent?, prompt?, cron?, enabled?, archived?: boolean
}  // 全部可选，至少一项；不含 repoId；archived 允许 true/false
// CreateTaskBodySchema 不变（创建一律 archived=false，不接受 archived 入参）
```

- `GET /api/tasks` 返回的元素必须带 `archived`；`TaskAgentInfo` 必须带 `binary` 与 `path`。
- 不新增事件类型/事件 schema；归档/取消归档不产生 task 事件（事件仍只由 run 终态 emit）。
- 前端类型以 `shared` 为单一事实来源（`frontend/src/types/index.ts` 已 `export type * from '@repo-watch/shared'`），最终不得残留重复本地 `Task`/`TaskRun`/`TaskTemplate`/`TaskAgentInfo` 定义。

### 3.2 持久化与旧库迁移（`store/db.ts` + `taskStore.ts`）
- `tasks` 表新增列 `archived INTEGER NOT NULL DEFAULT 0`。
- 新库建表语句直接包含该列；**旧库（10b 已存在的数据库）启动时必须幂等迁移**：`AppDatabase` 构造执行 `CREATE TABLE IF NOT EXISTS` 后读取 `PRAGMA table_info(tasks)`，若无 `archived` 列则执行 `ALTER TABLE tasks ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`；已有任务全部视为 `archived=false`，不得丢数据、不得重复 ALTER 报错。
- `TaskStore`：`insertTask`/`updateTask`/`toTask` 读写 `archived`（1/0 ↔ true/false）；`listTasks` 返回全部任务（含归档，按 createdAt 升序）；`getTask` 含 archived。
- 归档**不是删除**：task 与 task_runs 保留；`DELETE /api/tasks/:id` 仍是硬删除（含 archived 任务，运行中删除语义沿用 10b §3.5）。

### 3.3 自动化三态与归档语义
- 三态（前端与 API 统一口径，由 `Task` 派生）：
  - **已激活**：`archived=false && enabled=true`
  - **未激活**：`archived=false && enabled=false`
  - **已归档**：`archived=true`（无论 enabled 原值；归档时保留 enabled 原值，仅令 `nextRunAt=null`）
- 归档/取消归档统一通过 `PATCH /api/tasks/:id` 传 `{ archived: true | false }`（不新增端点）。
- **归档**：
  - 运行中（`taskRunner.isRunning(task.id)`）不允许归档 → `409 TASK_RUNNING`，任务不变。
  - 允许归档：`archived=true`、`updatedAt=now`、`nextRunAt=null`。
  - 已归档任务**不被调度**：`scheduler.tick()` 首先跳过 `task.archived`（即使其 nextRunAt 非空也直接跳过，不产生 run/事件/不改 nextRunAt）。
  - 已归档任务**不可手动运行**：`POST /api/tasks/:id/run` → `410 TASK_ARCHIVED`（不创建 run）。
  - 已归档任务仍可 `GET /api/tasks/:id/runs` 查看历史记录、可 `DELETE`、可 `PATCH` 改名/改 prompt/改 cron 等（`nextRunAt` 保持 `null`）。
- **取消归档**：`archived=false`、`updatedAt=now`；随后按当前 `enabled` 重算 `nextRunAt`（`enabled=true` → `nextRuns(cron, now, 1)[0] ?? null`；`enabled=false` → `null`）。取消归档不受仓库归档状态影响（沿用 10b：PATCH 不校验仓库归档）。
- **禁用/启用**（非归档）：沿用 10b：`enabled=false` → `nextRunAt=null`；`enabled=true` → 重算。
- `PATCH` 同时改多个字段时按最终状态计算：先取 `next={...task,...body}`，然后：
  1) 若 `next.archived === true` → `nextRunAt=null`；
  2) 否则若由归档恢复（`task.archived && !next.archived`）或 `cron` 变化或 `enabled` 变化 → 重算 `nextRunAt`；
  3) 其余保持原值。

### 3.4 智能体探测与创建/修改/运行约束（`agentRegistry.ts` + `server.ts`）
- 白名单与参数表不变（`pi`/`codebuddy`/`codex`/`claude`/`opencode`，全部 `--` 终止符、`shell:false`）。
- **探测方式不变：只查 PATH，不执行任何 CLI**（不跑 `--version`）。新增：
  - `resolveAgentPath(id, pathEnv = process.env.PATH ?? ''): string | null`：遍历 `pathEnv` 各目录，取 `path.join(dir, spec.bin)`，要求 `statSync().isFile()` 且 `accessSync(X_OK)`；命中返回 `path.resolve(candidate)`，否则 `null`。
  - `isAgentAvailable(id, pathEnv?)` 等价于 `resolveAgentPath(...) !== null`。
  - `listAgents(pathEnv = process.env.PATH ?? '')` 每次实时探测，返回 5 项（保持既有顺序 pi/codebuddy/codex/claude/opencode），每项 `{ id, label, binary: spec.bin, path, available }`；`available === (path !== null)`。
  - 探测无缓存；服务器每次调用读取当前 `process.env.PATH`（测试可临时置空 PATH 模拟未安装并恢复）。
- **创建约束**：`POST /api/tasks` 当 `!isAgentAvailable(body.agent)` → `422 { error: { code: 'AGENT_NOT_FOUND', ... } }`，不创建任务。
- **修改约束**：`PATCH /api/tasks/:id` 仅当 `body.agent !== undefined && body.agent !== task.agent` 时校验可用性；切换到一个不可用 agent → `422 AGENT_NOT_FOUND`；**未改变 agent（含保持一个当前已不可用的旧 agent）不校验可用性**（保证改名/改 cron/prompt/归档/取消归档/启停不被阻断）。
- **手动运行**：`POST /api/tasks/:id/run` 在启动前校验 `isAgentAvailable(task.agent)`，不可用 → `422 AGENT_NOT_FOUND`（不创建 run）；scheduler 到点运行仍由 TaskRunner 的 spawn error 路径兜底（`failed/AGENT_NOT_FOUND`，10b 行为不变）。
- **前端创建/编辑约束**（§4）：新建时智能体下拉**只渲染 available=true 的 agent**；编辑时同规则，但若当前任务 agent 已不可用，可保留当前值（标注未安装+警示）或切换到任一可用 agent，不允许切换到其他不可用 agent。

### 3.5 HTTP API（沿用 10b 契约与既有 hostOriginGuard / zod 校验）
- `GET /api/tasks`（可选 `?repoId=<uuid>`）→ `200 Task[]`，**包含 archived 任务**，按 createdAt 升序。
- `POST /api/tasks` → 校验顺序：zod `400 VALIDATION_FAILED` → cron 非法 `400` → 仓库不存在 `404 REPO_NOT_FOUND` / 已归档 `410 REPO_ARCHIVED` / 非 local `422 PATH_NOT_ALLOWED` → agent 不可用 `422 AGENT_NOT_FOUND` → `201 Task`（`archived=false`、`nextRunAt` 按 10b 计算）。不传 Origin → `403` 不变。
- `PATCH /api/tasks/:id`：
  - 任务不存在 → `404 TASK_NOT_FOUND`；zod 失败 → `400`；cron 非法 → `400`。
  - 切换 agent 到不可用 → `422 AGENT_NOT_FOUND`（仅当 `body.agent !== undefined && body.agent !== task.agent`）。
  - 归档运行中的任务 → `409 TASK_RUNNING`。
  - 其余归档/取消归档/启停/cron 规则见 §3.3；返回 `200 Task`。
  - 不校验仓库归档状态（10b 规则保留）。
- `DELETE /api/tasks/:id` → `204`；不存在 `404`；运行中删除沿用 10b（kill → failed TASK_DELETED + emit → 删行 → late close 幂等）；归档任务可直接删。
- `POST /api/tasks/:id/run` → 顺序：任务不存在 `404 TASK_NOT_FOUND` → 已归档 `410 TASK_ARCHIVED` → 正在运行 `409 TASK_RUNNING` → 仓库不存在 `404 REPO_NOT_FOUND` / 已归档 `410 REPO_ARCHIVED` / 非 local `422 PATH_NOT_ALLOWED` → agent 不可用 `422 AGENT_NOT_FOUND` → `202 { runId }`（不修改 nextRunAt）。
- `GET /api/tasks/:id/runs?limit=20` → 不变（归档任务仍可查）。
- `GET /api/tasks/templates` → 不变。
- `GET /api/tasks/agents` → `200 TaskAgentInfo[]`（含 `binary`、`path`、`available`；实时探测、不执行 CLI）。
- `GET /api/tasks/cron/preview` → 不变。
- 既有 `/api/repos`、`/api/status` 等端点不改；仓库目录页面直接复用，不新增后端端点。

### 3.6 侧边栏与路由契约（轨道 B，定死）
- 路由（`frontend/src/App.tsx`）：
  - `/automation/console` → 总控制台（组件 `Tasks`，文件 `frontend/src/pages/Tasks.tsx` 保留导出 `Tasks`）。
  - `/automation/agents` → 智能体面板（`Agents`，`frontend/src/pages/Agents.tsx`）。
  - `/automation` → `<Navigate to="/automation/console" replace />`。
  - `/tasks` → `<Navigate to="/automation/console" replace />`（旧地址兼容）。
  - `/repos` → 仓库目录（`RepoCatalog`，`frontend/src/pages/RepoCatalog.tsx`）；`/repos/:id` 仍为 `RepoDetail`；`/manage` 仍为 `ReposManage`。
- 侧边栏（`Sidebar.tsx`）顺序与行为：
  1) 概览 `/`（不变，end）
  2) **仓库目录** `/repos`（新增独立顶层 NavLink，aria-label「仓库目录」，lucide `FolderKanban` 图标；在 `/repos` 与 `/repos/:id` 均高亮）
  3) 仓库管理 `/manage`（不变）
  4) **自动化** 可展开分组：
     - 组头：`<button type="button" className=... aria-expanded={open} aria-controls="automation-subnav" aria-label="自动化">`，含 lucide `Bot`（或 `Cpu`）图标 + 文本「自动化」+ 展开箭头（`ChevronDown`/`ChevronRight`）；点击切换展开/收起。
     - 展开态：组头下方渲染 `id="automation-subnav"` 容器，含两个子 NavLink：
       - **总控制台** `/automation/console`（aria-label「总控制台」，lucide `Gauge`，子项缩进样式）
       - **智能体面板** `/automation/agents`（aria-label「智能体面板」，lucide `Bot`，子项缩进样式）
     - 默认 `open=true`；当路由进入 `/automation/*` 时自动展开（`useEffect` 监听 `useLocation().pathname`）；用户点击可收起/展开。
     - 折叠态（`sidebarCollapsed=true`）：不显示文本与组头；**直接显示两个子链接的图标态**（`总控制台`、`智能体面板`，aria-label 保留、仅 svg，仍高亮当前路由）；顶层链接全部仅图标 + aria-label（沿用既有行为）。
     - 不再存在顶层「自动化任务」链接（原 `/tasks` 链接由分组取代）。
  5) 手册 `/manual`（不变）。

### 3.7 总控制台页面（`Tasks.tsx`，`/automation/console`）
- 标题 `<h1>总控制台</h1>`，`data-testid="tasks-page"`；lead 说明自动化调度。保留「新建任务」按钮与 10b 全部表单/运行记录能力。
- **三态统计**（按全部任务实时计数）：`console-stat-active`（已激活）、`console-stat-inactive`（未激活）、`console-stat-archived`（已归档），各显示标签与数字。
- **状态筛选**：按钮组 `全部 / 已激活 / 未激活 / 已归档`（`aria-pressed`，testid `task-filter-all|active|inactive|archived`，按钮文本含计数），默认「全部」。任务列表按当前筛选显示；空状态文案区分（如「暂无已归档自动化」）。
- **任务卡片**（`task-card-<id>`）：
  - 新增 `data-state="active|inactive|archived"` 与状态徽标 `task-state-badge-<id>`（文本「已激活 / 未激活 / 已归档」）。
  - 保留 10b 信息：名称、目标仓库、agent 标签、周期、下次执行（归档显示「已归档」/null；未激活「已禁用」；无解「无」）、上次运行状态、运行记录、日志尾部。
  - 智能体不可用（当前 agents 列表中 `available=false`）时：卡片显示警示「智能体未安装」（testid `task-agent-missing-<id>`），且「立即运行」按钮禁用。
  - **已激活/未激活卡片操作**：启用开关（PATCH `{enabled}`，保留 testid `task-toggle-<id>`）、立即运行（`task-run-<id>`，运行中/agent 缺失时禁用）、运行记录（`task-runs-<id>`）、编辑（`task-edit-<id>`）、**归档**（`task-archive-<id>`，PATCH `{archived:true}`，运行中禁用或失败后显示错误）、删除（`task-delete-<id>`）。
  - **已归档卡片操作**：仅显示 运行记录（`task-runs-<id>`）、**取消归档**（`task-unarchive-<id>`，PATCH `{archived:false}`）、删除（`task-delete-<id>`）；不渲染启用开关/立即运行/编辑（归档为只读历史）。
  - 归档/取消归档成功后用 PATCH 响应更新本地 tasks；若切换到当前筛选不再匹配则从列表消失并更新统计。PATCH 失败（如 409 TASK_RUNNING）显示 `pageError`（`role="alert"`）。
- **新建/编辑表单（agent 约束）**：
  - 智能体 `<select>` 选项**只来自 `agents.filter(a => a.available)`**（创建与编辑均不渲染未安装的 agent 作为可选新值）。
  - 新建默认 agent = 第一个 available 的 agent；若列表无任何 available：显示提示 `no-available-agents`（「本机未检测到已安装的 CLI 智能体，请先在智能体面板查看检测结果」），agent 为空，「创建任务」按钮禁用且不可提交。
  - 应用模板：prompt/cron/templateId 照旧；agent 取 `template.defaultAgent`（若其 available）否则回退到第一个 available agent；无 available 则留空。
  - 编辑已有任务且 `task.agent` 不可用：下拉包含当前 agent 一项（标「（未安装）」且可保持选中）以及所有 available agent，显示 `agent-not-installed` 警示（当前智能体未安装，立即运行会返回 AGENT_NOT_FOUND）；允许保持当前值保存（PATCH 同值不校验）或切换到任一可用 agent；不可选择其它未安装 agent。
  - 表单其余行为保持 10b：cron 防抖预览 3 个时间、非法 cron 阻断、4 预设、模板、错误映射。

### 3.8 智能体面板页面（`Agents.tsx`，`/automation/agents`）
- 标题 `<h1>智能体面板</h1>`，`data-testid="agents-page"`；说明：检测本机 PATH 中已安装的白名单 CLI 智能体（只探测不执行），创建自动化时只能选择已检测到的智能体。
- 挂载时调用 `getAgents(client)`；顶部摘要 `agents-summary`「已检测到 X / 5」、刷新按钮「刷新检测」（重新 GET）、检测时间（本地时间字符串）。
- 5 张卡片 `agent-card-<id>`，`data-available="true|false"`：label、状态文本 `agent-status-<id>`（「已安装」/「未检测到」）、可执行文件 `binary`、解析路径 `path`（null 显示「未在 PATH 中找到可执行文件」）、状态徽标。
- 加载/错误（`role="alert"`）/刷新中状态；不提供安装或执行入口。

### 3.9 仓库目录页面（`RepoCatalog.tsx`，`/repos`）
- 标题 `<h1>仓库目录</h1>`，`data-testid="repo-catalog-page"`。
- 数据：`useRepos({ client, includeArchived: true })`（`GET /api/repos?includeArchived=1`）+ `useStatus(client)`（`GET /api/status`），按 id 合并（复用 `mergeRepoSummaries`；缺 status 时 watcherState 视为 `stopped`）。不新增后端端点。
- 展示**全部仓库**（local / github / gitlab，含已归档）：列表中每项 `catalog-repo-<id>` 包含：
  - 仓库名作为 `<Link to={`/repos/${repo.id}`}>`（点击打开既有详情页）；全部卡片/名称可点。
  - 类型标签：本地 / GitHub / GitLab。
  - 状态：watcher 状态（运行中 / 已停止 / 异常，可用 `StatusBadge`），归档徽标「已归档」（`catalog-archived-<id>`）或活跃状态；云端仓库可显示云端轮询标签。
  - 路径（local `repo.path`）或远程地址（`repo.remoteUrl`）。
  - 上次同步时间（`formatDateTime(repo.lastSyncedAt)`）。
- 顶部统计（全部 / 活跃 / 已归档数量，可选）与刷新按钮（重载 repos/status 或重新请求）；加载/错误/空状态。页面只读，不在此处提供注册/归档操作（仍由仓库管理负责）。

### 3.10 安全与边界
- 智能体检测只做 PATH 文件检查（`isFile` + `X_OK`），不执行 CLI、不写文件。
- 新增/修改 API 沿用既有 Origin/Host 守卫、zod 校验与错误脱敏；`archived` 只接受 boolean。
- 数据库迁移幂等、保留既有数据；不修改 `scripts/test.sh`、`e2e/**`。
- 仓库目录只读，复用既有 GET 端点；不新增云端访问/写入。
- 信任边界沿用 10b §3.8（白名单 CLI 以用户权限运行，prompt 非沙箱）。

## 4. 退出标准（可测）

### 4.1 后端（pi）
1. **旧库迁移**（`backend/test/`，可放 taskApi 或独立 `dbMigration.test.ts`）：用旧版 `tasks` 表结构（无 archived 列）建临时 SQLite 库并插入一条任务 → 构造 `AppDatabase` 后列存在、任务可读且 `archived=false`、可更新 archived；再次构造不报错。
2. **API 归档规则**（`taskApi.test.ts`）：
   - POST 创建返回 `archived:false`；GET /api/tasks 同时返回 active/inactive/archived。
   - PATCH `{archived:true}` → `archived=true` 且 `nextRunAt=null`；归档状态下 PATCH 改名仍 archived/nextRunAt=null。
   - PATCH `{archived:false}`：enabled=true 重算非空 nextRunAt；enabled=false 则 null。
   - 运行中归档 → `409 TASK_RUNNING` 且任务未归档；归档任务 POST run → `410 TASK_ARCHIVED` 且不建 run。
   - 归档任务可查 runs、可 DELETE 204。
3. **Agent 探测与约束**：
   - `GET /api/tasks/agents` 5 项均含 `binary`（非空字符串）与 `path`（字符串或 null），`available === (path !== null)`；临时构造含可执行文件的 PATH 时 `resolveAgentPath` 返回绝对路径、`listAgents` 对应项 available=true/path=该路径；不可执行文件或同名目录不算可用。
   - PATH 置空时：POST /api/tasks → `422 AGENT_NOT_FOUND`；PATCH 切换到不可用 agent → `422 AGENT_NOT_FOUND`；PATCH 未改 agent（保持当前可能不可用的 agent）改 name → 200；POST run → `422 AGENT_NOT_FOUND` 且不建 run；GET agents 全部 available=false/path=null（测试结束恢复 PATH）。
   - 既有行为不回归：POST 坏 agent 值仍 400；repo 404/410/422 映射、cron 400/无解、409 TASK_RUNNING（正在运行）、Origin 403 等原有用例保留。
4. **调度器**：`taskScheduler.test.ts` 增加 archived 任务（手动设 archived=true 且 nextRunAt 过期）tick 不 spawn、不产生 run/事件；既有 10b 生命周期/自动 commit/超时/skip/stop 测试全部保持通过（fixture 补 `archived:false`）。
5. 后端/共享 `npm run typecheck`、`npm run lint` 全过；新增/既有后端测试全过。

### 4.2 前端（codebuddy）
1. **Sidebar**（更新 `sidebar.test.tsx`）：展开态可见「自动化」分组按钮（aria-expanded）及子链接「总控制台」「智能体面板」；点击组头收起后子链接消失、再点展开；访问 `/automation/agents` 自动展开并高亮「智能体面板」；折叠态顶层链接仅图标+aria-label，且「总控制台」「智能体面板」仍以图标链接可达并高亮；「仓库目录」为独立链接，`/repos` 时高亮；旧顶层「自动化任务」不存在。
2. **路由**（更新 `routing`/`tasks` 测试）：`/automation/console` 渲染总控制台；`/tasks` 重定向到 `/automation/console`；`/automation` 重定向；`/automation/agents` 渲染智能体面板；`/repos` 渲染仓库目录；`/repos/:id` 仍渲染详情。
3. **总控制台**（更新 `tasks.test.tsx`，保留 10b 既有覆盖）：统计三态计数正确；筛选按钮过滤（全部/已激活/未激活/已归档，aria-pressed 与列表）；归档按钮发 PATCH `{archived:true}` 后卡片进入已归档（data-state/徽标/操作集变化）；取消归档发 PATCH `{archived:false}` 回到未激活/已激活；归档卡片无启用开关/立即运行/编辑；智能体不可用卡片显示警示且禁用立即运行；新建表单下拉不含未安装 agent（如 claude 不出现）、模板默认 agent 未安装时回退第一个 available、无可用 agent 时显示 `no-available-agents` 且提交禁用；编辑旧任务保留不可用当前 agent 时允许提交；保留并适配：模板填充、cron 预览/非法阻断/预设/无解、启用开关、立即运行与运行中禁用、运行记录与 logTail、删除、编辑 PATCH、task 事件渲染与 RepoDetail 分类筛选。
4. **智能体面板**（新增 `frontend/test/agents.test.tsx`）：/automation/agents 渲染 5 卡片、可用/未安装状态、binary/path 展示、摘要计数、刷新再次 GET、错误态。
5. **仓库目录**（新增 `frontend/test/repoCatalog.test.tsx`）：/repos 显示全部仓库（含 fixtures 中已归档 REPO_ID_4）及状态（运行中/已停止/异常、已归档徽标、类型、路径/remoteUrl、上次同步）；名称链接 href `/repos/<id>` 且点击进入详情页（RepoDetail 标题/事件流可渲染）；侧边栏高亮；加载/空/错误态。
6. **fakeTransport 对齐**：`DEFAULT_TASK_AGENTS` 补 `binary`/`path`；任务创建默认 `archived:false`；PATCH 支持 `archived`（true→nextRunAt null；false 按 enabled 重算）；POST/PATCH 对不可用 agent（available=false）返回 `422 AGENT_NOT_FOUND`（与后端一致）；保留既有路由行为。
7. 前端 `npm run typecheck`、`npm run lint`、`npm run build` 全过；`npm test` 全过且不删既有用例（基线 19 文件 119 用例，用例数只增不减）；类型无重复本地定义（与 shared 对齐）。

### 4.3 整体与验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` OK → `bash scripts/test.sh` → `RESULT: PASS` → `cd e2e && npx playwright test` → 6 passed。
2. 边界：`git status --porcelain`（含未跟踪）仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 无改动；两轨各自 `[DEV-DONE]` 列全部改动文件与聚合 sha256。
3. 真实冒烟（启动 daemon，保留既有用户数据库验证旧库迁移）：
   - `GET /api/tasks/agents`：返回 5 项含 binary/path；本机不存在的 claude available=false/path=null，存在者 path 为绝对路径；`POST /api/tasks` 用 claude → `422 AGENT_NOT_FOUND`。
   - 用可用 agent 创建临时任务 → `PATCH {archived:true}` 返回 archived=true/nextRunAt=null → `POST run` 返回 `410 TASK_ARCHIVED` → `PATCH {archived:false}` 重算 nextRunAt → `GET /api/tasks` 可见 archived 字段（清理：DELETE 任务 + 归档临时仓库）。
   - 页面 HTTP 200：`/automation/console`、`/automation/agents`、`/repos`、`/tasks`；既有仓库详情页 `/repos/<id>` 正常。
   - 人工检查：侧边栏「自动化」可展开/收起且含 总控制台/智能体面板；仓库目录列出所有仓库与状态并可点入详情；总控制台三态统计/筛选/归档可用；智能体面板显示本机检测结果；新建表单只列已安装 agent。
4. 落 `docs/acceptance-phase-10c.md`，commit + push，重启服务并打开页面交付。

## 5. 非本阶段范围（禁止）
- 安装/下载/升级 CLI 智能体（只检测已安装）；执行任意自定义命令或 shell
- 修改 10b 的事件 schema/任务执行管线语义（除归档跳过与 agent 不可用校验外）
- 云端仓库自动化、自动 push、多机调度
- 仓库目录内注册/归档/凭据管理（仍归「仓库管理」）；修改 RepoDetail 功能
- 可视化 cron 拖拽、OS 级沙箱
- 修改 `scripts/test.sh`、`e2e/**`

## 6. 协调点
- 双轨并行：pi（轨道 A）先落地 `shared/src/task.ts`（archived、TaskAgentInfo.binary/path）以便 codebuddy typecheck；codebuddy（轨道 B）按 §3.6–§3.9 契约与 fakeTransport 独立开发/测试。
- 契约交汇点：§3.1 schema、§3.5 API 错误码/字段、§3.6 路由与侧边栏。前端不得依赖后端实现先行（用 fakeTransport mock 测试）；最终 `frontend/src/types/index.ts` 只 re-export shared。
- 两轨各自 `[DEV-DONE]` 给 codex 独立审核，各需连续 3 次 PASS；双轨过审后 opencode 统一验收。
