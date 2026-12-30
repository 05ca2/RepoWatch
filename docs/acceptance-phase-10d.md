# Repo Watch — Phase 10d 阶段验收记录（扩展智能体检测白名单 + 仓库目录筛选与排序）

> 执行者：opencode（协调者）
> 时间：2026-12-30
> 审核：Phase 10d spec v1 连续 3 次 PASS；轨道 A（pi，shared/backend）连续 3 次 PASS（5 文件聚合 sha256 `ebc3ed53…db7af9`）；轨道 B（codebuddy，frontend）连续 3 次 PASS（7 文件聚合 sha256 `675a6f82…e7ab6`）

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲（停 daemon pid 88864） | ✅ 验收前已停；验收后以新构建重启服务（pid 34734） |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK` |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（shared/backend/frontend 构建与测试全过） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 白名单 11 项（`GET /api/tasks/agents`） | ✅ 返回 11 项且顺序固定：pi / codebuddy / codex / claude / opencode / gemini / cursor-agent / goose / grok / qwen / aider；均含 `binary/path/available`，`available === (path !== null)` |
| 6 | 本机真实检测 | ✅ 8 / 11 已安装：pi、codebuddy、codex、opencode、**gemini**、**cursor-agent**、**goose**、**grok** 均解析为绝对路径；claude、qwen、aider `path=null / available=false`（不依赖执行任何 CLI） |
| 7 | 新 agent 创建约束 | ✅ 对有效本地仓库 `POST /api/tasks` 指定 claude / qwen / aider 均返回 `422 AGENT_NOT_FOUND`；指定可用新 agent `gemini` 返回 `201`、`archived:false`、`nextRunAt` 正常计算；冒烟任务已 DELETE 204、临时仓库已归档 |
| 8 | 参数构造安全边界 | ✅ 单测覆盖 11 个 agent：位置组（pi/codebuddy/codex/claude/opencode/cursor-agent）prompt 为最后单参数且位于 `--` 之后；内嵌组（gemini/goose/grok/qwen/aider）prompt 内嵌于单个 `--flag=<prompt>` argv；`shell:false` 未变 |
| 9 | 单测 | ✅ 后端：agentRegistry 7/7、taskApi 23/23、taskScheduler 26/26（含 11 agent 一次 tick spawn 参数断言、临时 PATH 探测/422/201/202、空 PATH 11 项不可用）；前端：21 文件 148 用例全过（新增 11 卡片/8-of-11/零安装、RepoCatalog 默认活跃优先/各筛选/各排序/组合/筛选+排序叠加/重置/空态/统计不变、tasks 下拉与 10c 既有覆盖保留） |
| 10 | 页面与真实浏览器走查（Playwright Chromium） | ✅ `/automation/agents`：h1 智能体面板、摘要「已检测到 8 / 11」、11 张卡片（gemini/cursor-agent/goose/grok 显示已安装与绝对路径；qwen/aider 未检测到）。`/repos`：h1 仓库目录；默认顺序活跃仓库（05ca2/repository-control-app）在最前、已归档 7 个在后；状态=已归档 → 只显示 7 个；已归档+GitHub → 只显示 `octocat/Hello-World`（显示 1 / 8）；重置筛选恢复 8 项并隐藏重置按钮；首字母顺序/倒序、时间顺序/倒序（按加入时间）顺序均验证正确；活跃+name-asc 与无匹配空态（catalog-empty-filtered）正常；无控制台错误 |
| 11 | 构建与边界 | ✅ typecheck / lint / build 全过；`git status --porcelain` 仅 `shared/**`、`backend/**`、`frontend/**`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 无改动；前端类型仍单一来源 shared |
| 12 | 测试脚本锁定 | ✅ `scripts/test.sh.sha256` 校验通过，未修改 |

## 真实冒烟摘要

- **智能体检测扩展**：`GET /api/tasks/agents` 实测本机 8 已安装 / 3 未安装，新增 4 款本机已安装 CLI（gemini、cursor-agent、goose、grok）被真实检测到；claude、qwen、aider 未安装。
- **创建约束**：未安装的 claude/qwen/aider 创建自动化被后端 `422 AGENT_NOT_FOUND` 拒绝；已安装的 gemini 创建成功（不执行真实 CLI，避免消耗额度），随后清理临时任务与临时仓库。
- **智能体面板**：浏览器显示 11 卡与「已检测到 8 / 11」，新智能体的 label、binary、路径、状态正确。
- **仓库目录**：默认活跃仓库置顶、已归档置底；新增状态/运行状态/类型三组筛选（AND，只显示匹配项）、按加入时间排序与首字母排序、显示计数、重置筛选、无匹配空态全部在真实数据上验证通过；点击仓库可进入详情页（既有行为保留）。

## 结论

Phase 10d 验收通过。Repo Watch 现已检测 11 款白名单 CLI 智能体（新增 Gemini、Cursor Agent、Goose、Grok、Qwen Code、Aider），创建自动化仍仅可选已安装 agent；仓库目录默认活跃优先，并支持状态/运行状态/类型筛选与默认/首字母/时间多种排序方式。
