# Repo Watch — Phase 10e 阶段验收记录（白名单 15 项：qoder 替换 qwen + 新增 trae/zcode/copilot/kimi）

> 执行者：opencode（协调者）
> 时间：2026-12-30
> 审核：Phase 10e spec v1 连续 3 次 PASS；轨道 A（pi，shared/backend）连续 3 次 PASS（5 文件聚合 sha256 `62a6b051…1c2a`）；轨道 B（codebuddy，frontend 测试）连续 3 次 PASS（3 文件聚合 sha256 `34c3d8f0…9c59b`）

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲（停 daemon pid 34734） | ✅ 验收前已停；验收后以新构建重启服务（pid 71043） |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK` |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（shared/backend/frontend 构建与测试全过） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 白名单 15 项（`GET /api/tasks/agents`） | ✅ 返回 15 项且顺序固定：pi / codebuddy / codex / claude / opencode / gemini / cursor-agent / goose / grok / **qoder** / aider / **trae** / **zcode** / **copilot** / **kimi**；**`qwen` 已移除**；均含 `binary/path/available`，`available === (path !== null)` |
| 6 | 本机真实检测 | ✅ 8 / 15 已安装：pi、codebuddy、codex、opencode、gemini、cursor-agent、goose、grok 解析为绝对路径；claude、aider 及新增 trae(`traecli`)、zcode、qoder、copilot、kimi 本机未安装 → `path=null / available=false`（仍只做 PATH 探测，不执行任何 CLI） |
| 7 | 新 agent 创建约束 | ✅ 对有效临时仓库 `POST /api/tasks`：trae / zcode / qoder / copilot / kimi 均返回 `422 AGENT_NOT_FOUND`；`agent:'qwen'` 返回 `400 VALIDATION_FAILED`；可用 `gemini` 返回 `201`、`archived:false`、`nextRunAt` 正常计算；冒烟任务已 DELETE 204、临时仓库已归档并清理 |
| 8 | 参数构造安全边界 | ✅ 单测覆盖 15 个 agent：位置组 8 个（pi/codebuddy/codex/claude/opencode/cursor-agent/qoder/trae）prompt 为最后单参数且位于最后一个 `--` 之后；内嵌组 7 个（gemini/goose/grok/aider/zcode/copilot/kimi）prompt 内嵌于单个 `--flag=<prompt>` argv、无裸 prompt；`buildAgentArgs` 由 `AgentSpec.leading/prefix/promptFlag` 数据驱动；`qwen`/未知 id 抛 `VALIDATION_FAILED`；`shell:false` 未变 |
| 9 | 单测 | ✅ 后端任务域 68/68（agentRegistry 7：15 id 顺序/表/逐元素参数；taskApi 25：15 项 agents、临时 PATH 探测 `qoder/zcode/copilot/kimi/traecli`、同名目录/不可执行排除、空 PATH 15 项不可用 + 新 agent 422 + qwen 400、可执行 qoder POST 201/run 202、legacy qwen 行 raw 读取不崩溃；taskScheduler 26：一 tick 15 agent spawn 8 位置 + 7 内嵌精确 argv；cron 8；dbMigration 2）。前端 21 文件 148 用例全过（fakeTransport 15 项 8 可用/7 不可用、Agents 15 卡摘要 8/15 与零安装 0/15、无 qwen、Tasks 下拉 8 项与编辑 claude 10 项、无可用 15 项；`frontend/src` 零改动） |
| 10 | 页面与真实浏览器走查（Playwright Chromium） | ✅ `/automation/agents`：h1 智能体面板、摘要「已检测到 8 / 15」、15 张卡片、无 `agent-card-qwen`；新增卡片 Qoder(`qoder`)、Trae(`traecli`)、ZCode(`zcode`)、GitHub Copilot(`copilot`)、Kimi Code(`kimi`) 均显示「未检测到」与未在 PATH 中找到；`/automation/console` 新建任务弹窗智能体下拉仅列出本机已安装 8 项（pi/codebuddy/codex/opencode/gemini/cursor-agent/goose/grok）；无控制台错误。`/repos`、`/automation/console` 页面均 200 |
| 11 | 构建与边界 | ✅ typecheck / lint / build 全过；`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/test/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 无改动；`frontend/src/**`、RepoCatalog、TaskRunner、调度/归档/事件语义未改；类型单一来源 shared |
| 12 | 测试脚本锁定 | ✅ `scripts/test.sh.sha256` 校验通过，未修改 |

## 真实冒烟摘要

- **白名单调整**：`qwen`（Qwen Code）已从枚举/registry/前端 fake 中移除，提交 `agent:'qwen'` 被 schema 校验拒绝为 `400 VALIDATION_FAILED`；Qoder 在其原位置加入，并新增 Trae（binary `traecli`）、ZCode、GitHub Copilot、Kimi Code。
- **检测结果**：`GET /api/tasks/agents` 实测 15 项，本机 8 已安装 / 7 未安装，`available === (path !== null)` 全成立；新增 5 款本机均未安装（如实显示未检测到，不执行 CLI）。
- **创建约束**：未安装的新 5 款创建自动化被 `422 AGENT_NOT_FOUND` 拒绝；已安装的 gemini 创建成功（不执行真实 CLI），随后清理临时任务与临时仓库。
- **智能体面板**：浏览器显示 15 卡与「已检测到 8 / 15」，新增 5 卡 label/binary/状态/路径正确，无 qwen 卡片；总控制台新建任务下拉只列 8 个已安装项。

## 结论

Phase 10e 验收通过。Repo Watch 智能体白名单为 15 款（pi、CodeBuddy、Codex、Claude、OpenCode、Gemini、Cursor Agent、Goose、Grok、**Qoder**、Aider、**Trae**、**ZCode**、**GitHub Copilot**、**Kimi Code**），Qwen Code 已由 Qoder 替换；仍只做 PATH 探测，创建自动化仅可选已安装 agent。
