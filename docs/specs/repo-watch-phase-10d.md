# Repo Watch — Phase 10d Spec v1：扩展智能体检测白名单 + 仓库目录筛选与排序

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：用户 2026-12-30 新需求 + Phase 10c（已交付 9361560）+ Phase 10b 白名单契约
> 产出方：pi（轨道 A：`shared/` + `backend/`）+ codebuddy（轨道 B：`frontend/`）——并行
> 审核者：codex

> 用户原话："再多添加几款智能体的检测，并且在仓库目录界面中默认是活跃仓库在最上面，但是也可以通过要新添加的filter（只显示已筛选到的）和顺序调整（首字母顺序，首字母倒序，时间顺序，时间倒序等）"

---

## 1. 背景与目标

Phase 10c 已交付智能体面板（白名单 5 个：pi / codebuddy / codex / claude / opencode）、创建自动化仅可选已检测到 agent、独立「仓库目录」页面。本阶段按用户反馈做两项增强：

1. **扩展智能体检测**：白名单从 5 个增至 **11 个**（新增 gemini、cursor-agent、goose、grok、qwen、aider），继续只做 PATH 探测（不执行 CLI）；智能体面板展示全部 11 个；新建/编辑自动化的可选 agent 随白名单自动扩展（仅已安装可选）。本机已安装的新增智能体应被真实检测到（gemini、cursor-agent、goose、grok 在本机 PATH 中）。
2. **仓库目录筛选与排序**：仓库目录默认让**活跃仓库排在前面、已归档仓库排在最后**；新增筛选器（状态 / 运行状态 / 类型，应用后列表**只显示筛选匹配的仓库**）与排序方式选择（默认活跃优先、首字母顺序、首字母倒序、时间顺序、时间倒序）。

不新增后端 HTTP 端点；不修改仓库目录的只读定位（注册/归档仍在仓库管理）。

## 2. 交付物

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/task.ts                # AgentIdSchema 扩展为 11 个
backend/src/tasks/agentRegistry.ts # AGENT_SPECS 扩展 + buildAgentArgs 支持新 agent 参数形态
backend/test/taskApi.test.ts      # 11 项 agents 断言、新 agent 探测/POST/PATCH/run 用例
backend/test/taskScheduler.test.ts # 全 11 agent 的 spawn 参数断言（新形态）、archived 等既有用例保留
backend/test/agentRegistry.test.ts（新增，可选） # buildAgentArgs 逐 agent 精确断言
```
### 轨道 B（codebuddy，`frontend/`）
```
frontend/src/pages/Agents.tsx          # 总数动态化（/ {agents.length}，不再硬编码 5）
frontend/src/pages/RepoCatalog.tsx     # 默认活跃优先 + 筛选器（只显示匹配项）+ 排序方式 + 计数/重置/空态
frontend/src/styles/repoCatalog.module.css # 筛选/排序控件样式（沿用既有设计变量）
frontend/test/fakeTransport.ts         # DEFAULT_TASK_AGENTS 扩展到 11 项（含 binary/path/available）
frontend/test/agents.test.tsx          # 11 卡片、摘要 8 / 11、零安装用例适配
frontend/test/tasks.test.tsx           # 可选 agent 列表随 11 项 fake 更新（其余断言保持）
frontend/test/repoCatalog.test.tsx     # 默认活跃优先 + 各筛选 + 各排序 + 计数/重置/空态
```

## 3. 数据模型与契约（定死）

### 3.1 白名单扩展（`shared/src/task.ts`）

```ts
export const AgentIdSchema = z.enum([
  'pi', 'codebuddy', 'codex', 'claude', 'opencode',
  'gemini', 'cursor-agent', 'goose', 'grok', 'qwen', 'aider',
]);
```
- 顺序固定为以上 11 项（前 5 项保持 10b/10c 顺序不变，新增 6 项追加在后）；`AGENT_IDS = AgentIdSchema.options` 即为该顺序。
- 其余 schema 不变：`Task.agent` / `CreateTaskBody.agent` / `UpdateTaskBody.agent` / `TaskTemplate.defaultAgent` / `TaskAgentInfo.id` 自动接受新值；`TaskAgentInfo` 字段（id/label/binary/path/available）不变。
- 旧任务（agent 为前 5 项之一）完全兼容，无需数据迁移；`ERROR_MESSAGES.AGENT_NOT_FOUND` 等前端映射不变。

### 3.2 智能体参数表（`backend/src/tasks/agentRegistry.ts`，定死）

`AgentSpec = { id: AgentId; label: string; bin: string; ... }`，`AGENT_SPECS: Record<AgentId, AgentSpec>` 必须覆盖全部 11 项（TS 穷尽检查）。`buildAgentArgs(id, prompt): string[]` 按下列规则生成 argv（**绝不使用 shell；`shell: false` 不变；prompt 永远作为单个 argv 元素/单个 `--flag=<prompt>` 参数传递，不拆分、不拼接命令**）：

**A. 位置参数组（沿用 `--` 终止符，prompt 严格位于最后一个 `--` 之后且为最后一个参数）**
| id | label | binary | buildAgentArgs 输出 |
| --- | --- | --- | --- |
| `pi` | pi | `pi` | `['--print', '--no-session', '--', prompt]`（不变） |
| `codebuddy` | CodeBuddy | `codebuddy` | `['-p', '--dangerously-skip-permissions', '--', prompt]`（不变） |
| `codex` | Codex | `codex` | `['exec', '--dangerously-bypass-approvals-and-sandbox', '--', prompt]`（不变） |
| `claude` | Claude | `claude` | `['-p', '--dangerously-skip-permissions', '--', prompt]`（不变） |
| `opencode` | OpenCode | `opencode` | `['run', '--', prompt]`（不变） |
| `cursor-agent` | Cursor Agent | `cursor-agent` | `['-p', '--force', '--', prompt]`（Cursor CLI print 模式 + 自动授权，prompt 在 `--` 后） |

**B. 内嵌参数组（prompt 作为单个 `--flag=<prompt>` 形式的 argv 元素，避免以 `-` 开头的 prompt 被当成选项）**
| id | label | binary | buildAgentArgs 输出 |
| --- | --- | --- | --- |
| `gemini` | Gemini | `gemini` | `['--yolo', `--prompt=${prompt}`]` |
| `goose` | Goose | `goose` | `['run', '--no-session', `--text=${prompt}`]` |
| `grok` | Grok | `grok` | `['--always-approve', `--single=${prompt}`]` |
| `qwen` | Qwen Code | `qwen` | `['--yolo', `--prompt=${prompt}`]` |
| `aider` | Aider | `aider` | `['--yes-always', '--no-auto-commits', '--no-pretty', `--message=${prompt}`]` |

- `buildAgentArgs` 实现建议：`AgentSpec` 保留 `prefix: string[]` 给位置参数组；新增可选字段（如 `promptFlag?: string` 或 `buildArgs`）给内嵌参数组；未知 id 仍抛 `Error('VALIDATION_FAILED')`。
- 测试要求：对 11 个 id 逐一断言 `buildAgentArgs(id, '--help - 今日资讯')` 与上表完全一致（位置组：包含 prompt 作为最后且唯一参数，最后 `--` 在倒数第二位；内嵌组：包含 `--flag=--help - 今日资讯` 单元素且不出现裸 prompt 元素）；`AGENT_SPECS` 的所有 `bin` 均为上表 binary。
- `resolveAgentPath` / `isAgentAvailable` / `listAgents` 探测机制不变（PATH 遍历、`statSync().isFile()`、`accessSync(X_OK)`、返回绝对路径、不执行 CLI、不缓存）；`listAgents` 返回 11 项，顺序与 §3.1 一致，每项 `{ id, label: spec.label, binary: spec.bin, path, available }`。
- HTTP 契约不变（§10c §3.5）：
  - `GET /api/tasks/agents` → 11 项；
  - `POST /api/tasks` 用未安装 agent（含新增 agent）→ `422 AGENT_NOT_FOUND`；用已安装新 agent（如临时 PATH 放入可执行 `gemini`）→ `201`，`archived=false`，nextRunAt 计算不变；
  - `PATCH /api/tasks/:id` 切换到未安装新 agent → `422 AGENT_NOT_FOUND`；未改 agent 不校验可用性（同 10c 规则）；
  - `POST /api/tasks/:id/run` 未安装 agent → `422 AGENT_NOT_FOUND` 且不建 run；已安装新 agent → `202`；
  - 运行管线（TaskRunner）无需改动（`buildAgentArgs` + `spec.bin` 自动生效）；`spawn error ENOENT → failed/AGENT_NOT_FOUND` 兜底保留。

### 3.3 智能体面板（`frontend/src/pages/Agents.tsx`）
- 摘要 `agents-summary` 文本为 `已检测到 {availableCount} / {agents.length}`（加载完成后即 `X / 11`；不硬编码 5）。
- 卡片按 `GET /api/tasks/agents` 返回顺序渲染全部 11 张（`agent-card-<id>`、`data-available`、`agent-status-<id>`、`agent-binary-<id>`、`agent-path-<id>` 保持 10c 规则）；`cursor-agent` 的 testid 为 `agent-card-cursor-agent` 等。
- 其余（标题、说明、刷新检测、检测时间、错误态、不提供安装/执行）保持 10c 不变。

### 3.4 前台 fakeTransport（`frontend/test/fakeTransport.ts`）
`DEFAULT_TASK_AGENTS` 扩展为 11 项，顺序/ id / label / binary 与 §3.1/§3.2 一致；默认 `available` 模拟本机（**8 已安装 / 3 未安装**）：
- available=true（path 如 `/usr/local/bin/<binary>`）：`pi`、`codebuddy`、`codex`、`opencode`、`gemini`、`cursor-agent`、`goose`、`grok`
- available=false（path=null）：`claude`、`qwen`、`aider`
- 既有 fake 任务路由逻辑不变（POST/PATCH 不可用 agent 422、PATCH archived、run 410 等继续有效）；仅因 agent 列表扩展，`tasks.test.tsx` 中新建/编辑下拉的期望选项更新为：
  - 新建可选：`pi, codebuddy, codex, opencode, gemini, cursor-agent, goose, grok`（顺序按 fake 列表顺序）
  - 编辑当前不可用 `claude` 的下拉：`claude` 在首、其余同上 8 个可用项（不出现 `qwen`/`aider`）
- `agents.test.tsx` 更新：默认摘要 `已检测到 8 / 11`；断言 11 张卡片（含新增 6 项 label/binary/status）；零安装用例构造 11 项全不可用并断言 `已检测到 0 / 11`。

### 3.5 仓库目录筛选与排序（`frontend/src/pages/RepoCatalog.tsx`）

**状态（组件本地 state，不新增 URL 参数/后端接口）**
```ts
type StatusFilter = 'all' | 'active' | 'archived';              // 默认 'all'
type WatcherFilter = 'all' | 'running' | 'stopped' | 'error';   // 默认 'all'
type TypeFilter = 'all' | 'local' | 'github' | 'gitlab';        // 默认 'all'
type SortOrder = 'default' | 'name-asc' | 'name-desc' | 'time-asc' | 'time-desc'; // 默认 'default'
```

**数据处理顺序**：`summaries`（`useRepos({ includeArchived: true })` + `useStatus` + `mergeRepoSummaries` 的结果，保持现有获取/刷新/合并逻辑）→ 依次应用三个筛选（AND 关系：全部匹配才保留）→ 应用排序 → 渲染列表。

**筛选定义（应用后列表只显示匹配项，不匹配的仓库从列表消失）**
- 状态：`all` 全部 / `active` = `!repo.archived`（活跃）/ `archived` = `repo.archived`（已归档）。
- 运行状态：`all` 全部 / `running` / `stopped` / `error`，匹配 `repo.watcherState`。
- 类型：`all` 全部 / `local` / `github` / `gitlab`，匹配 `repo.type`。
- 组合示例：状态=活跃 + 运行状态=异常 + 类型=GitLab → 仅同时满足者。

**排序定义**
- `default` **默认（活跃优先）**：`archived=false` 在前、`archived=true` 在后；同组内保持 API 返回的相对顺序（稳定排序，可用原始下标作为平局键）。
- `name-asc` **首字母顺序（A→Z）**：按 `repo.name.localeCompare(other.name, 'zh-Hans-CN', { sensitivity: 'base', numeric: true })` 升序；完全相等时按 `id` 字典序稳定。
- `name-desc` **首字母倒序（Z→A）**：`name-asc` 的逆序（同规则取反，平局仍按 id 或与 name-asc 严格相反）。
- `time-asc` **时间顺序（早→晚）**：按 `repo.createdAt`（仓库加入/创建时间）升序；相等按 `id`。
- `time-desc` **时间倒序（晚→早）**：按 `repo.createdAt` 降序；相等按 `id`。
- 说明：选择非 `default` 排序时不再强制活跃在上（严格按所选排序）；`default` 才做活跃优先分组。`createdAt` 为非空 ISO datetime，直接按 `Date.parse` / 字符串比较（ISO UTC 可直接字符串比较）。

**UI 控件（testid 定死，均位于 `catalog-controls` 容器内）**
- 筛选按钮组（button，点击切换，`aria-pressed={active}`）：
  - 状态（容器 `aria-label="状态筛选"`）：`catalog-filter-status-all`「全部」/ `catalog-filter-status-active`「活跃」/ `catalog-filter-status-archived`「已归档」
  - 运行状态（容器 `aria-label="运行状态筛选"`）：`catalog-filter-watcher-all`「全部」/ `catalog-filter-watcher-running`「运行中」/ `catalog-filter-watcher-stopped`「已停止」/ `catalog-filter-watcher-error`「异常」
  - 类型（容器 `aria-label="类型筛选"`）：`catalog-filter-type-all`「全部」/ `catalog-filter-type-local`「本地」/ `catalog-filter-type-github`「GitHub」/ `catalog-filter-type-gitlab`「GitLab」
- 排序选择：`<label>排序方式 <select data-testid="catalog-sort" aria-label="排序方式">`，options：
  - `default`「默认（活跃优先）」
  - `name-asc`「首字母顺序（A→Z）」
  - `name-desc`「首字母倒序（Z→A）」
  - `time-asc`「时间顺序（早→晚）」
  - `time-desc`「时间倒序（晚→早）」
- 计数 `catalog-count`：`显示 {filteredSorted.length} / {summaries.length} 个仓库`（无筛选时也显示）。
- 重置筛选按钮 `catalog-reset-filters`「重置筛选」：当任一筛选不是 `all` 时显示；点击将三个筛选都恢复 `all`（排序保持不变）。
- 列表容器 `data-testid="catalog-list"`（`<ul>`），列表项 DOM 顺序即筛选排序后的顺序；每项保持 10c 的 `catalog-repo-<id>`、名称 `<Link to={/repos/${id}}>`、类型标签、`StatusBadge`、活跃/已归档徽标（`catalog-archived-<id>`）、路径或 remoteUrl、上次同步时间、云端轮询标签。
- 顶部统计（全部/活跃/已归档）继续按**全部仓库**统计，不随筛选变化；刷新按钮、加载态、错误态（`role="alert"`、`repo-catalog-error`）保持。
- 空状态：
  - `summaries.length === 0`：`暂无仓库`（保持，同 10c）。
  - `summaries.length > 0 && filteredSorted.length === 0`：`catalog-empty-filtered`「没有符合筛选条件的仓库」（并提供重置筛选按钮）。
- 页面保持只读，不提供注册/归档/删除操作；侧边栏「仓库目录」高亮/进入详情行为不变。

## 4. 退出标准（可测）

### 4.1 后端（pi）
1. `shared` / `backend` typecheck、lint、build 全过；`scripts/test.sh` 与 `e2e/**` 未改动。
2. 白名单：`AgentIdSchema.options` 与 `AGENT_IDS` 等于 11 项固定顺序；`AGENT_SPECS` 覆盖 11 项且 bin 正确；`buildAgentArgs` 对 11 个 id 逐一与 §3.2 表逐元素相等（含 `--help - 今日资讯` 特殊 prompt 用例：位置组 prompt 为最后一个元素且位于最后 `--` 之后；内嵌组 prompt 内嵌于单个 `--flag=...` 元素）。
3. `GET /api/tasks/agents` 返回 11 项且顺序/ id / binary 与 §3.1-3.2 一致，`available === (path !== null)`，`binary` 非空；既有 PATH 临时目录探测用例扩展覆盖新增 binary（例如放入可执行 `gemini`/`goose` 命中并返回绝对路径；同名目录/不可执行文件不算可用；非可执行 `cursor-agent` 返回 null）。
4. 空 PATH（测试后恢复）：11 项全部 `available=false, path=null`；`POST /api/tasks` 使用新 agent（如 `gemini`）→ `422 AGENT_NOT_FOUND`；`PATCH` 切换到未安装新 agent → 422；`PATCH` 未改 agent 改名 → 200；`POST .../run` 未安装 → 422 不建 run；临时 PATH 含可执行 `gemini` 时 `POST` 创建 `agent:'gemini'` → 201 `archived:false`、`POST .../run` → 202。
5. `taskScheduler.test.ts`：`keeps prompts with leading dashes...` 用例扩展为全部 11 个 agent 一次 tick 均 spawn：位置参数组（pi/codebuddy/codex/claude/opencode/cursor-agent）断言 `--` 终止符、prompt 最后；内嵌参数组（gemini/goose/grok/qwen/aider）断言对应 `--flag=--help - 今日资讯` 单参数与固定 flags（如 gemini `['--yolo', '--prompt=--help - 今日资讯']`）；其余 10b/10c 调度器用例（生命周期、archived 跳过、自动 commit、超时、skip、stop）全部保持通过。
6. 既有任务域测试不回归（`taskApi` / `taskScheduler` / `cron` / `dbMigration` 全过）；旧任务读取/更新/运行逻辑不受新枚举影响。

### 4.2 前端（codebuddy）
1. `Agents`（更新 `agents.test.tsx`）：渲染 11 张卡片（含 `gemini`、`cursor-agent`、`goose`、`grok`、`qwen`、`aider` 的 label/binary/状态/path）；默认摘要 `已检测到 8 / 11`；刷新再次 GET；错误态；零安装（11 项全部 unavailable）摘要 `已检测到 0 / 11`。
2. `Tasks`（更新 `tasks.test.tsx`）：新建表单可选 agent 为 fake 默认中 8 个可用项（不出现 claude/qwen/aider）；模板回退仍取第一个可用（pi）；编辑不可用 `claude` 下拉为 `['claude', ...8 个可用项]` 并可同值保存；总控制台其余 10c 覆盖全部保持通过。
3. `RepoCatalog`（更新 `repoCatalog.test.tsx`）：
   - **默认排序**：输入顺序为 `[REPO_ID_4(已归档), REPO_ID_1, REPO_ID_2, REPO_ID_3]` 时，默认渲染顺序为 `[REPO_ID_1, REPO_ID_2, REPO_ID_3, REPO_ID_4]`（活跃在上、已归档在下，同组保持输入相对顺序）；默认排序 select 值为 `default`。
   - **首字母顺序/倒序**：fixtures（repo-watch / acme/widgets / acme/docs / legacy-tool）下 `name-asc` 顺序 `[REPO_ID_3, REPO_ID_2, REPO_ID_4, REPO_ID_1]`，`name-desc` 顺序 `[REPO_ID_1, REPO_ID_4, REPO_ID_2, REPO_ID_3]`。
   - **时间顺序/倒序**（按 createdAt）：`time-asc` `[REPO_ID_4, REPO_ID_1, REPO_ID_2, REPO_ID_3]`，`time-desc` `[REPO_ID_3, REPO_ID_2, REPO_ID_1, REPO_ID_4]`。
   - **筛选**：状态=已归档只显示 `REPO_ID_4`（且计数 `显示 1 / 4 个仓库`）；状态=活跃显示 1/2/3；运行状态=异常只显示 3；运行状态=运行中显示 1/2；类型=GitHub 只显示 2；类型=本地显示 1/4；组合筛选（如 活跃+运行中+本地 → 只显示 1）；`aria-pressed` 正确；重置筛选恢复 4 项且隐藏重置按钮；无匹配组合显示 `catalog-empty-filtered` 且列表为空；无仓库时仍显示 `暂无仓库`；顶部统计仍为 全部 4/活跃 3/已归档 1 且不随筛选改变。
   - 筛选与排序可叠加（例如 状态=活跃 + `name-asc` → `[REPO_ID_3, REPO_ID_2, REPO_ID_1]`）。
   - 保留 10c 既有覆盖：全部仓库列表信息、点击名称进入 RepoDetail、侧边栏高亮、刷新重新请求 `/api/repos?includeArchived=1` 与 `/api/status`、错误态。
4. `Agents`/`RepoCatalog` 不新增依赖、不改 shared/backend/scripts/e2e；`npm run typecheck`、`npm run lint`、`npm run build`、`npm test` 全过（前端用例数只增不减；原基线 21 文件 142 用例）。
5. 类型仍单一来源 shared（`frontend/src/types/index.ts` 仅 re-export）；新增 agent id 在模板字符串/testid 中无类型错误。

### 4.3 整体与验收（opencode）
1. 停 6500 daemon（当前 pid 88864）→ `shasum -a 256 -c scripts/test.sh.sha256` OK → `bash scripts/test.sh` RESULT: PASS → `cd e2e && npx playwright test` 6 passed。
2. 边界：`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 无改动；两轨 `[DEV-DONE]` 附全部改动文件 + 聚合 sha256。
3. 真实冒烟（重启 daemon）：
   - `GET /api/tasks/agents` 返回 11 项含 binary/path/available；本机 gemini、cursor-agent、goose、grok 为绝对路径且 available=true；claude、qwen、aider path=null、available=false；用 claude/qwen/aider 创建 → 422 AGENT_NOT_FOUND。
   - 页面 HTTP 200：`/automation/agents`、`/repos`；浏览器走查：智能体面板显示 11 卡与 `已检测到 X / 11`；仓库目录默认活跃在前已归档在后；切换筛选只显示匹配仓库；切换各排序顺序正确；重置筛选恢复；点击仓库进入详情正常。
   - 不残留测试数据（临时任务/仓库清理）。
4. 落 `docs/acceptance-phase-10d.md`，commit + push，重启服务并交付。

## 5. 非本阶段范围（禁止）
- 安装/下载/升级 CLI 智能体、执行任意自定义命令或 shell、改变 `shell:false` 与 prompt 作为数据的安全边界
- 新增后端端点或修改仓库目录数据获取方式；仓库目录内注册/归档/删除/凭据管理
- 修改任务调度/归档/事件语义（除白名单与参数构造外）
- 修改 `scripts/test.sh`、`e2e/**`

## 6. 协调点
- 双轨并行：pi 先在 `shared/src/task.ts` 落地 11 项 `AgentIdSchema`（codebuddy typecheck 依赖）；codebuddy 按 §3.3–§3.5 与 fakeTransport 独立开发/测试。
- 契约交汇点：§3.1 枚举顺序、§3.2 agent 表（label/binary/buildAgentArgs 形态）、§3.4 fake 默认 11 项（8 可用/3 不可用）、§3.5 RepoCatalog 控件 testid 与排序/筛选语义。
- 两轨各自发 `[DEV-DONE]` 给 codex，独立连续 3 次 PASS；双轨过审后 opencode 统一验收。
