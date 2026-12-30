# Repo Watch — Phase 10e Spec v1：智能体白名单扩容（替换 qwen 为 Qoder，新增 Trae / ZCode / Copilot / Kimi Code）

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：用户 2026-12-30 新需求 + Phase 10d（已交付 199c83d）+ Phase 10d 参数形态契约
> 产出方：pi（轨道 A：`shared/` + `backend/`）+ codebuddy（轨道 B：`frontend/` 测试适配）——并行
> 审核者：codex

> 用户原话："再在智能体面板中添加trae，zcode，Qoder（替换qwen code），copliot，kimi code等智能体"

---

## 1. 背景与目标

Phase 10d 已把智能体检测白名单扩为 11 款（pi / codebuddy / codex / claude / opencode / gemini / cursor-agent / goose / grok / qwen / aider），只做 PATH 探测（不执行 CLI），智能体面板动态显示 `已检测到 X / N`，创建/编辑自动化仅可选已安装 agent。

本阶段按用户新需求调整白名单：

1. **移除 `qwen`（Qwen Code）**，由 **Qoder** 替代（`qwen` 不再属于白名单，提交 `agent:'qwen'` 将被 schema 校验拒绝为 400）。
2. **新增 4 款**：**Trae**、**ZCode**、**Copilot（GitHub Copilot）**、**Kimi Code**（`kimi`）——连同 Qoder 共新增 5 款。
3. 白名单总数由 11 → **15**；仍只做 PATH 探测，不新增后端端点，不改变任务调度/归档/事件语义，不改 `shell:false` 与 prompt 单 argv 的安全边界。
4. 智能体面板/自动化下拉随接口返回自动适配（`Agents.tsx` 已是动态总数，无需改动业务代码）；测试 fixture 与断言同步更新。

不涉及仓库目录（RepoCatalog）改动。

## 2. 交付物

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/task.ts                  # AgentIdSchema 15 项（移除 qwen，新增 trae/zcode/qoder/copilot/kimi）
backend/src/tasks/agentRegistry.ts  # AGENT_SPECS 15 项 + 参数表（qwen 删除）+ buildAgentArgs 数据驱动
backend/test/agentRegistry.test.ts  # 15 id 顺序/表/参数逐元素断言（更新）
backend/test/taskApi.test.ts        # 15 项 agents 断言、新 binary PATH 探测、422/400/201/202（更新）
backend/test/taskScheduler.test.ts  # 全 15 agent 一次 tick spawn 参数断言（更新），其余用例保留
```
### 轨道 B（codebuddy，`frontend/` 测试）
```
frontend/test/fakeTransport.ts      # DEFAULT_TASK_AGENTS 15 项（移除 qwen，新增 5 项：均为不可用，见 §3.4）
frontend/test/agents.test.tsx       # 15 卡片、摘要 8 / 15、零安装 0 / 15（更新）
frontend/test/tasks.test.tsx        # 新建/编辑下拉期望选项、无可用 agent 用例扩为 15 项（更新）
```
- `frontend/src/**` 预计无需改动（`Agents.tsx` 摘要已是 `{availableCount} / {agents.length}`、卡片按接口顺序渲染；`RepoCatalog` 不动）。若确有必要仅限测试适配所需的最小改动并说明。

## 3. 数据模型与契约（定死）

### 3.1 白名单（`shared/src/task.ts`）

```ts
export const AgentIdSchema = z.enum([
  'pi', 'codebuddy', 'codex', 'claude', 'opencode',
  'gemini', 'cursor-agent', 'goose', 'grok', 'qoder', 'aider',
  'trae', 'zcode', 'copilot', 'kimi',
]);
```
- 顺序固定为以上 **15 项**：前 10 项沿用 10d 顺序但**删除 `qwen`，在其原位置放入 `qoder`**，再追加 `trae`、`zcode`、`copilot`、`kimi`。
- `AGENT_IDS = AgentIdSchema.options` 即该固定顺序。
- 其余 schema 不变；`qwen` 从枚举中消失，任何提交/模板引用 `agent:'qwen'` 的请求按既有 schema 校验返回 `400 VALIDATION_FAILED`（不新增错误码）。
- 旧任务兼容：前 10 项（除 qwen）完全兼容。历史数据中若存在 `qwen` 任务（本轮验收库中无），不再是白名单 agent；无需数据迁移，但后端读取/列表不得因出现旧 `qwen` 行而崩溃（保持 raw 读取；运行/切换时按未知 agent 走既有失败路径）。测试不依赖本机已安装状态。

### 3.2 智能体参数表（`backend/src/tasks/agentRegistry.ts`，定死）

`AGENT_SPECS: Record<AgentId, AgentSpec>` 必须穷尽覆盖 15 项，`buildAgentArgs(id, prompt): string[]` 对 15 个 id 输出如下（**绝不使用 shell；`shell: false` 不变；prompt 永远作为单个 argv 元素或单个 `--flag=<prompt>` 元素传递，不拆分、不拼接**）：

**A. 位置参数组（prompt 位于 `--` 终止符之后且为最后一个参数；前缀以 `--` 结尾）**

| id | label | binary | buildAgentArgs 输出 |
| --- | --- | --- | --- |
| `pi` | pi | `pi` | `['--print', '--no-session', '--', prompt]`（不变） |
| `codebuddy` | CodeBuddy | `codebuddy` | `['-p', '--dangerously-skip-permissions', '--', prompt]`（不变） |
| `codex` | Codex | `codex` | `['exec', '--dangerously-bypass-approvals-and-sandbox', '--', prompt]`（不变） |
| `claude` | Claude | `claude` | `['-p', '--dangerously-skip-permissions', '--', prompt]`（不变） |
| `opencode` | OpenCode | `opencode` | `['run', '--', prompt]`（不变） |
| `cursor-agent` | Cursor Agent | `cursor-agent` | `['-p', '--force', '--', prompt]`（不变） |
| `qoder` | Qoder | `qoder` | `['-p', '--dangerously-skip-permissions', '--', prompt]`（官方 `qoder -p` 非交互 + 跳过权限确认 + `--` 终止符） |
| `trae` | Trae | `traecli` | `['exec', '--dangerously-bypass-approvals-and-sandbox', '--', prompt]`（TRAE CLI 2.0 `traecli exec`，与 Codex exec 同形；二进制名为 `traecli`） |

**B. 内嵌参数组（prompt 作为单个 `--flag=<prompt>` argv 元素，避免以 `-` 开头的 prompt 被当成选项）**

| id | label | binary | buildAgentArgs 输出 |
| --- | --- | --- | --- |
| `gemini` | Gemini | `gemini` | `['--yolo', `--prompt=${prompt}`]`（不变） |
| `goose` | Goose | `goose` | `['run', '--no-session', `--text=${prompt}`]`（不变） |
| `grok` | Grok | `grok` | `['--always-approve', `--single=${prompt}`]`（不变） |
| `aider` | Aider | `aider` | `['--yes-always', '--no-auto-commits', '--no-pretty', `--message=${prompt}`]`（不变） |
| `zcode` | ZCode | `zcode` | `['--mode', 'yolo', `--prompt=${prompt}`]`（zai-org/ZCode CLI：`--prompt` 非交互、`--mode yolo` 显式自动授权） |
| `copilot` | GitHub Copilot | `copilot` | `['--allow-all', '--no-ask-user', `--prompt=${prompt}`]`（GitHub Copilot CLI：`--prompt=` 非交互 + 全权限 + 不暂停提问） |
| `kimi` | Kimi Code | `kimi` | `[`--prompt=${prompt}`]`（Kimi Code CLI：`--prompt=` 非交互模式默认自动批准工具；**不传** 已移除的 `--print`，也不与 `--yolo` 组合） |

- **已删除**：`qwen`（Qwen Code）从 `AGENT_SPECS` / `AgentIdSchema` 中移除，`buildAgentArgs('qwen' as AgentId, ...)` 走未知 id → 抛 `Error('VALIDATION_FAILED')`。
- 实现要求（吸收 10d 审核建议）：把固定 flags 迁入 `AgentSpec`（如可选 `leading?: string[]`），`buildAgentArgs` 由数据驱动（`spec.promptFlag !== undefined ? [...(spec.leading ?? []), `${spec.promptFlag}=${prompt}`] : [...(spec.prefix ?? []), prompt]`），不再按 id 硬编码分支；未知 id 仍抛 `Error('VALIDATION_FAILED')`。
- `resolveAgentPath` / `isAgentAvailable` / `listAgents` 探测机制不变（PATH 遍历、`statSync().isFile()`、`accessSync(X_OK)`、返回绝对路径、不执行 CLI、不缓存）；`listAgents` 返回 **15 项**，顺序与 §3.1 一致，每项 `{ id, label, binary, path, available }`。
- 二进制名核对：`trae`→`traecli`，`zcode`→`zcode`，`qoder`→`qoder`，`copilot`→`copilot`，`kimi`→`kimi`（`binary` 字段即上表，PATH 探测按该名查找）。
- HTTP 契约不变（沿用 10c/10d）：
  - `GET /api/tasks/agents` → 15 项；
  - `POST /api/tasks`：未安装的新 agent（trae/zcode/qoder/copilot/kimi）→ `422 AGENT_NOT_FOUND`；`agent:'qwen'` → `400 VALIDATION_FAILED`；临时 PATH 放入可执行新 binary（如 `qoder`）→ `201`，`archived=false`，nextRunAt 计算不变；
  - `PATCH /api/tasks/:id`：切换到未安装新 agent → `422 AGENT_NOT_FOUND`；未改 agent 不校验可用性（同 10c）；切换到 `qwen` → `400`；
  - `POST /api/tasks/:id/run`：未安装 agent → `422 AGENT_NOT_FOUND` 且不建 run；已安装新 agent → `202`；
  - `TaskRunner` / 调度器 / 归档 / 事件语义不改；`spawn error ENOENT → failed/AGENT_NOT_FOUND` 兜底保留。

### 3.3 智能体面板（`frontend/src/pages/Agents.tsx`）

- 业务代码无需改动（10d 已实现动态摘要 `已检测到 {availableCount} / {agents.length}` 与按返回顺序渲染卡片）。
- 页面显示 15 张卡片（`agent-card-trae`、`agent-card-zcode`、`agent-card-qoder`、`agent-card-copilot`、`agent-card-kimi` 等）；`qwen` 卡片消失。

### 3.4 前台 fakeTransport（`frontend/test/fakeTransport.ts`）

`DEFAULT_TASK_AGENTS` 更新为 **15 项**，顺序/id/label/binary 严格按 §3.1/§3.2；默认 `available` 模拟本机（**8 已安装 / 7 未安装**）：
- available=true（path `/usr/local/bin/<binary>`）：`pi`、`codebuddy`、`codex`、`opencode`、`gemini`、`cursor-agent`、`goose`、`grok`（8 项，沿用 10d 默认）
- available=false（path=null）：`claude`、`aider`、`trae`、`zcode`、`qoder`、`copilot`、`kimi`（7 项）
- 删除 `qwen` 项。既有 fake 路由逻辑不变（POST/PATCH 不可用 agent 422、PATCH archived、run 410、模板回退等继续有效）。

### 3.5 前端测试期望（定死）

- `agents.test.tsx`：
  - 默认摘要 `已检测到 8 / 15`；断言 15 张卡片（含新增 `trae`/Trae/traecli、`zcode`/ZCode/zcode、`qoder`/Qoder/qoder、`copilot`/GitHub Copilot/copilot、`kimi`/Kimi Code/kimi 的 label/binary/状态/路径）且不再有 `agent-card-qwen`。
  - 零安装用例构造 15 项全部 unavailable 并断言 `已检测到 0 / 15`。
  - 刷新再次 GET、错误态保留。
- `tasks.test.tsx`：
  - 新建可选 agent 期望为 `['pi', 'codebuddy', 'codex', 'opencode', 'gemini', 'cursor-agent', 'goose', 'grok']`（不出现 claude/aider/trae/zcode/qoder/copilot/kimi/qwen）。
  - 编辑不可用 `claude` 下拉期望为 `['claude', ...上述 8 项]`。
  - 无可用 agent 用例构造 15 项全 unavailable（`no-available-agents` 保留）。
  - 其余 10c/10d 覆盖全部保持通过。

## 4. 退出标准（可测）

### 4.1 后端（pi）
1. `shared` / `backend` typecheck、lint、build 全过；`scripts/test.sh` 与 `e2e/**` 未改动。
2. 白名单：`AgentIdSchema.options` 与 `AGENT_IDS` 等于 15 项固定顺序，且**不含 `qwen`**；`AGENT_SPECS` 覆盖 15 项且 label/bin 与 §3.2 一致。
3. `buildAgentArgs` 对 15 个 id 逐一与 §3.2 表逐元素相等（含 `--help - 今日资讯` 特殊 prompt：位置组 prompt 为最后元素且位于最后 `--` 之后；内嵌组 prompt 内嵌于单个 `--flag=...` 元素、无裸 prompt）；`buildAgentArgs('qwen' as AgentId, ...)` 抛 `VALIDATION_FAILED`；未知 id 同样抛错；既有 `pi`/`gemini`/`aider` 普通 prompt 用例保留。
4. `GET /api/tasks/agents` 返回 15 项且顺序/id/binary 与 §3.1-3.2 一致，`available === (path !== null)`；临时 PATH 探测用例扩展覆盖新增 binary（放入可执行 `qoder`/`zcode`/`copilot`/`kimi`/`traecli` 命中并返回绝对路径；同名目录/不可执行文件不算可用）。
5. 空 PATH（测试后恢复）：15 项全部 `available=false, path=null`；`POST /api/tasks` 用新增 agent（trae/zcode/qoder/copilot/kimi）→ `422 AGENT_NOT_FOUND`；`POST` 用 `qwen` → `400`；`PATCH` 切换到未安装新 agent → 422；`PATCH` 未改 agent 改名 → 200；`PATCH` 切 `qwen` → 400；`POST .../run` 未安装 → 422 不建 run；临时 PATH 含可执行 `qoder` 时 `POST` 创建 `agent:'qoder'` → 201 `archived:false`、`POST .../run` → 202。
6. `taskScheduler.test.ts`：`spawns every whitelisted agent in one tick...` 用例扩展为 **15 个 agent** 一次 tick 均 spawn（`expect(spawned).toHaveLength(15)`）：
   - 位置参数组 8 个（pi/codebuddy/codex/claude/opencode/cursor-agent/qoder/trae）断言精确 argv、`--` 终止符、prompt 最后；
   - 内嵌参数组 7 个（gemini/goose/grok/aider/zcode/copilot/kimi）断言精确 argv 与单个 `--flag=--help - 今日资讯`、无裸 prompt；
   - 其余 10b/10c 调度器用例（生命周期、archived 跳过、自动 commit、超时、skip、stop）全部保持通过。
7. 既有任务域测试不回归（`agentRegistry` / `taskApi` / `taskScheduler` / `cron` / `dbMigration` 全过）。

### 4.2 前端（codebuddy）
1. `Agents`：默认 15 卡与 `已检测到 8 / 15`；新 5 项卡片 label/binary/状态/路径正确；`agent-card-qwen` 不存在；零安装 15 项全不可用 → `已检测到 0 / 15`；刷新/错误态保留。
2. `Tasks`：新建下拉 8 个可用项（顺序如 §3.5）；编辑 claude 下拉 `['claude', ...8 项]`；无可用 agent 用例 15 项全 unavailable；总控制台其余覆盖全部保持通过。
3. 前端 `npm run typecheck`、`npm run lint`、`npm run build`、`npm test` 全过（用例数只增不减；原基线 21 文件 148 用例）。
4. 类型仍单一来源 shared；不改 `shared/`、`backend/`、`scripts/test.sh`、`e2e/**`、RepoCatalog；零新依赖。

### 4.3 整体与验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` OK → `bash scripts/test.sh` RESULT: PASS → `cd e2e && npx playwright test` 6 passed。
2. 边界：`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 无改动；两轨 `[DEV-DONE]` 附全部改动文件 + 聚合 sha256。
3. 真实冒烟（重启 daemon）：
   - `GET /api/tasks/agents` 返回 15 项含 binary/path/available；`qwen` 不在列表中；本机可检测项保持 8 个可用（pi/codebuddy/codex/opencode/gemini/cursor-agent/goose/grok），新增 5 项（trae/zcode/qoder/copilot/kimi）本机未安装 → `path=null / available=false`（以 `available === (path !== null)` 为主断言）；
   - `POST /api/tasks` 用 trae/zcode/qoder/copilot/kimi 任一 → `422 AGENT_NOT_FOUND`；用 `qwen` → `400`；用已有可用 gemini → `201`（随后清理临时任务与临时仓库）；
   - 页面 HTTP 200：`/automation/agents`、`/repos`；浏览器走查 `/automation/agents`：15 张卡片、摘要 `已检测到 8 / 15`、新 5 张卡片显示未检测到（或本机若已安装则显示绝对路径）、无 qwen；创建任务弹窗下拉仅 8 个可用项且含新 5 项时按可用性过滤（本机不出现新增 5 项）。
   - 不残留测试数据。
4. 落 `docs/acceptance-phase-10e.md`，commit + push，重启服务并交付。

## 5. 非本阶段范围（禁止）
- 安装/下载/升级 CLI 智能体、执行任意自定义命令或 shell、改变 `shell:false` 与 prompt 作为数据的安全边界
- 新增后端端点；修改任务调度/归档/事件语义；修改仓库目录（RepoCatalog）筛选/排序
- 多二进制别名探测（每个 agent 仅探测 §3.2 表中的单一 binary；`trae` 探测 `traecli`，不探测 `trae`）
- 修改 `scripts/test.sh`、`e2e/**`

## 6. 协调点
- 双轨并行：pi 先在 `shared/src/task.ts` 落地 15 项 `AgentIdSchema`（codebuddy typecheck 依赖）。
- 契约交汇点：§3.1 枚举顺序（15 项、无 qwen）、§3.2 agent 表（label/binary/buildAgentArgs 形态）、§3.4 fake 默认 15 项（8 可用/7 不可用）、§3.5 前端测试期望。
- 两轨各自发 `[DEV-DONE]` 给 codex，独立连续 3 次 PASS；双轨过审后 opencode 统一验收。
