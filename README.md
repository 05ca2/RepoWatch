[English](README.en.md) | 简体中文

# Repo Watch（仓库监控平台）v1.0.0

本地 + 云端仓库（GitHub / GitLab）监控平台。记录文件新增 / 修改 / 删除 / 改名、git commit / push / pull / fetch / merge / branch / tag，以及云端 push / PR / Issue 与自动化任务事件；事件以 JSONL 落盘并建 SQLite 索引，由本机常驻服务与 Web 界面（`http://127.0.0.1:6500`）提供实时事件流、文件浏览、云端镜像、Webhook 与定时自动化能力。

## 1. 环境要求

- Node.js **≥ 20**
- npm

## 2. 下载与安装

提供两种下载与安装方式（Homebrew 推荐，或 git clone 源码安装与构建）：

### 方式一：Homebrew（推荐，macOS）

安装后提供 `repo-watch` 命令，支持 `start [--no-open]`、`stop`、`status`、`register`、`list`、`archive`、`rebuild` 等全部 CLI 子命令；formula 自动处理 `node` 依赖，数据目录默认 `~/.repository-control`。

```bash
brew tap 05ca2/tap
brew install repo-watch
repo-watch start
```

### 方式二：git clone（源码）

源码方式的安装与构建步骤如下：

```bash
git clone https://github.com/05ca2/RepoWatch.git
cd RepoWatch
npm install
npm run build
npx repo-watch start
```

也可用 `node backend/dist/cli.js start` 启动。服务仅监听 `127.0.0.1`，端口固定 **6500**，`start` 成功后自动打开浏览器。

## 3. CLI 命令

服务仅监听 `127.0.0.1`，端口固定 **6500**。`start` 成功后会自动打开浏览器。

| 命令 | 说明 |
| --- | --- |
| `repo-watch start` | 启动守护进程（watcher + HTTP），写 pid 锁防多实例，成功后自动打开浏览器 |
| `repo-watch start --no-open` | 同上，但**不**自动打开浏览器 |
| `repo-watch stop` | 读 pid 优雅停机（flush 队列、关闭 watcher/db），清理陈旧 pid |
| `repo-watch status` | 输出运行态、pid、端口 6500、各仓库 `lastSyncedAt`、事件数 |
| `repo-watch register <path>` | 注册本地仓库（realpath 规范化） |
| `repo-watch list [--all]` | 列出仓库（`--all` 含已归档） |
| `repo-watch archive <id>` | 取消监控（软删除，历史事件保留） |
| `repo-watch rebuild` | 从 `events.jsonl` 幂等重建 SQLite 索引 |

环境变量 **`REPO_WATCH_HOME`** 可覆盖数据目录（联调/测试隔离用），默认 `~/.repository-control`。

## 4. 数据存储

`~/.repository-control/`（目录权限 **700**），共 8 项：

| 文件 / 目录 | 说明 |
| --- | --- |
| `events.jsonl` | 事件原始档案（权威源），只追加，写后 fsync |
| `events.db` | SQLite 索引（`id` UNIQUE），可从 JSONL 完整幂等重建 |
| `fp-cache.db` | 文件指纹缓存（rename 关联用） |
| `config.json` | 仓库注册表 + 凭据元数据（迁移成功后不含 token），权限 **600**，原子写入 |
| `tokens.json` | 钥匙串不可用时的 token 回退存储，权限 **600**，原子写入 |
| `repo-watch.pid` | 单实例锁（含 pid 与启动时间） |
| `mirrors/` | 云端仓库本地镜像目录（按需同步） |
| `task-logs/` | 自动化任务运行日志（每次运行一份，API 仅返回尾部 ≤2000 字符） |

## 5. Web 界面与功能总览

侧边栏按「概览 → 仓库目录 → 仓库管理 → 自动化（可折叠分组）→ 手册 → 设置」排列，下半部分提供<strong>实时监测自动化 / 定时自动化</strong>两个开关与分布滑块（15%–60%，默认 35%，持久化于 `repo-watch-sidebar-automation`），折叠态保留紧凑开关；支持深色 / 浅色主题（设置中切换并持久化）、侧边栏折叠（仅保留图标与 `aria-label`），右下角提供 GitHub Star 提示（可关闭，关闭 3 天后重现）。

- **监控引擎**：本地 fs 监听（chokidar，add / modify / delete / rename，指纹 + inode 关联、200ms 去抖、初始基线不重放历史）；git 轮询（30s，commit / branch / tag，push 与 fetch 通过 remote-tracking reflog 的 `update by push` 区分，merge-base 对齐，checkpoint 去重）；云端轮询（默认 **3min**，可在设置中调节 1min / 3min / 5min / 10min，GitHub / GitLab PAT，ETag + 事件 id checkpoint 去重，限流指数退避 1min → 30min）。
- **概览 `/`**：事件统计卡片（总事件 / 今日事件 / 文件事件 / Git 事件 / 云端事件 / 仓库数）、仓库列表、最近活动与 SSE 实时事件流。
- **仓库目录 `/repos`**：查看全部仓库（含已归档），点击名称进入详情。默认**活跃仓库置顶、已归档置底**（同组保持加入顺序）；支持三维筛选（状态：全部 / 活跃 / 已归档；运行状态：全部 / 运行中 / 已停止 / 异常；类型：全部 / 本地 / GitHub / GitLab，AND 组合、只显示匹配项）；5 种排序（默认活跃优先、首字母 A→Z、首字母倒序 Z→A、时间顺序早→晚、时间倒序晚→早，时间按加入时间 `createdAt`）；显示 `X / Y 个仓库` 计数、重置筛选（不改变排序）与无匹配空态。
- **仓库管理 `/manage`**：注册本地仓库（绝对路径，realpath 规范化）、扫描父目录批量注册；云端凭据（GitHub / GitLab PAT，密码框输入，优先存系统钥匙串，不可用时回退 `tokens.json`，凭据列表 / 删除）；列出云端仓库并添加；Webhook 配置（GitHub / GitLab 接收 URL、生成 / 轮换密钥一次性明文、公网隧道提示）；已注册仓库的活跃 / 已归档列表。
- **仓库详情 `/repos/:id`**：事件流（实时连接状态 + `Last-Event-ID` 断线补发，支持分类 / 动作 / 时间 / 关键词筛选与分页）、文件浏览器、语法高亮预览、下载、git 历史版本（仅 40 位 SHA）；云端仓库另展示镜像状态（同步中 / 就绪 / 失败）、同步时间与「立即同步」，同步中 / 失败时显示文件列表提示。
- **自动化（可折叠分组）**：
  - **总控制台 `/automation/console`**（旧 `/tasks` 自动重定向至此）：新建 / 编辑任务（名称、目标仓库、智能体、5 段 cron 表达式 + 4 个预设 + 下次 3 次执行预览、Prompt、模板），内置「每日 AI 资讯」模板（`{{date}}` 当日日期占位符）；三态 **已激活 / 未激活 / 已归档**，统计与筛选；启用 / 停用、立即运行、归档 / 取消归档、运行记录与日志尾部（`logTail`）。任务运行中不可归档（`409 TASK_RUNNING`），已归档任务不可运行（`410 TASK_ARCHIVED`），调度器重叠到期记 `skipped`、单次超时 30 分钟强杀、重启恢复遗留运行。执行成功（exit 0）后对 git 仓库自动 `git add -A && git commit`，提交信息 `chore(task): <名称> — <YYYY-MM-DD HH:mm>`（不 push），记录 `commitHash` 并写入 `category=task` 事件。运行记录每条提供「查看详情」链接，进入**运行详情页 `/automation/console/runs/:taskId/:runId`**：集中展示触发方式、起止时间、耗时、退出码、提交与错误，完整日志为文件末尾最多 200,000 字符（超长显示截断提示），支持复制日志与刷新；运行中任务可「取消运行」（记为 `CANCELLED_BY_USER` 失败，随后允许立即再次运行）。
  - **实时监测自动化（watch）**：与定时自动化并列，在总控制台通过「定时自动化 / 实时监测自动化」页签管理；按仓库 + 文件 glob 匹配模式（`watchPattern`，如 `meetings/**/*.md`）+ 触发动作（`watchActions`：`add` / `modify` / `rename`，默认 `add` + `modify`）+ 智能体 + Prompt，在匹配文件事件到达时自动运行（例：仓库放入会议转写文件 → 自动整理成会议纪要）。Prompt 支持 `{{file}}`（仓库相对路径）、`{{fileName}}`（文件名）、`{{repo}}`、`{{date}}` 占位符；复用既有任务运行记录、运行详情、日志、取消、通知与自动 commit 机制，同文件 30 秒冷却去重。全局开关由侧边栏「实时监测自动化」控制（`realtimeAutomationEnabled`）。
  - **Webhook 投递历史**（仓库管理 → Webhook → 投递历史）：展示最近 20 条入站投递结果（平台 / 事件类型 / 结果 / 摘要），共 6 种结果：已接收 / 已忽略 / 未匹配仓库 / 签名无效 / 请求体无效 / 密钥未配置；支持刷新与清空。记录存于 `events.db` 的 `webhook_deliveries` 表（最多保留最新 200 条），仅存结果摘要，**绝不保存请求体、请求头、签名或密钥**。
  - **智能体面板 `/automation/agents`**：实时 PATH 探测白名单 CLI 智能体（只探测不执行、不缓存），展示可执行文件 `binary`、解析路径与已安装状态，`已检测到 X / N` 动态摘要及「刷新检测」。创建 / 编辑任务**仅能选择本机已安装的智能体**，未安装返回 `422 AGENT_NOT_FOUND`。
  - **15 款白名单智能体**（固定顺序）：`pi`、`codebuddy`（CodeBuddy）、`codex`（Codex）、`claude`（Claude）、`opencode`（OpenCode）、`gemini`（Gemini）、`cursor-agent`（Cursor Agent）、`goose`（Goose）、`grok`（Grok）、`qoder`（Qoder）、`aider`（Aider）、`trae`（Trae，可执行文件 `traecli`）、`zcode`（ZCode）、`copilot`（GitHub Copilot）、`kimi`（Kimi Code）。**Qwen Code 已由 Qoder 替换**，不再支持 `qwen`。
- **用户手册 `/manual`**：站内 9 章使用说明，与本文档同步；在 `/settings` 切换语言后可阅读完整英文版（与中文版 9 章同锚点）。
- **设置中心 `/settings`**：外观与布局（主题 / 强调色 / 时间线密度 / 语言切换 **简体中文 / English** / 侧边栏折叠）、**同步**（同步间隔可选 1 / 3 / 5 / 10 分钟，默认 3 分钟；本地 fs 实时监听与 git 轮询 30s 不受影响）、通知偏好（浏览器桌面通知 / 云端事件通知 / 任务失败通知与权限状态）、快捷键说明、关于与数据目录；侧边栏在「手册」后提供「设置」入口。语言选择独立持久化（默认简体中文），切换后全站界面、通知与提示即时生效。
- **双语支持**：站内用户手册 `/manual` 提供中英两版（英文 9 章、同锚点），本文档提供 [English 版 README](README.en.md)；GitHub Release `v1.0.0` 说明亦为中英双语。
- **命令面板（⌘K / Ctrl+K）**：顶栏搜索按钮或快捷键打开，支持跨仓库 / 自动化任务 / 事件全局搜索（250ms 防抖），以及页面导航、切换主题、折叠 / 展开侧边栏等快捷命令；↑↓ 选择、Enter 执行、Esc 关闭。
- **Dashboard 活动趋势**：概览页统计卡下方展示近 7 / 30 / 90 天事件趋势柱、活动热力条、事件分类分布（文件 / Git / 云端 / 任务）与活跃仓库 Top 5（纯 CSS 自绘，无图表依赖）。
- **通知中心与 Toast**：顶栏铃铛显示未读数，监听 SSE 自动生成云端事件与任务失败 / 超时 / 跳过通知（站内列表持久化，可开启浏览器桌面通知、全部已读 / 清空 / 在设置中调整偏好）；任务创建、编辑、运行、归档、取消归档、删除与智能体检测刷新等操作显示成功 Toast 轻提示。

## 6. HTTP API / SSE / Webhook

- REST `/api/*` 提供仓库、事件、文件、云端凭据 / 镜像、Webhook 配置与自动化任务接口；`GET /api/search?q=&limit=5` 跨仓库 / 任务 / 事件只读搜索，`GET /api/stats/overview?days=30` 返回按天趋势、全库分类统计与活跃仓库 Top 5；`GET/PATCH /api/automation/settings` 查询/更新自动化开关（`realtimeAutomationEnabled` / `scheduledAutomationEnabled`）与同步间隔（`syncIntervalMs` 默认 180000，可选 60000/180000/300000/600000）；`GET /api/tasks?type=watch|schedule` 按任务类型过滤，任务支持 `type`/`watchPattern`/`watchActions` 与 `TaskRunTrigger` 的 `watch`；`GET /api/tasks/:id/runs/:runId` 返回单次运行详情（完整日志末尾最多 200,000 字符 + 截断标记），`POST /api/tasks/:id/runs/:runId/cancel` 取消运行中的任务（记为 `CANCELLED_BY_USER`），`GET /api/webhook/deliveries?limit=1..200`（可选 `platform` / `outcome` 过滤）查询 Webhook 投递历史，`DELETE /api/webhook/deliveries` 清空投递记录；SSE `/api/events/stream` 支持 `Last-Event-ID` 断线补发与分类 / 动作 / 时间 / 关键词过滤；生产模式托管 `frontend/dist` 并支持 SPA 深链回退。
- Webhook 接收端点：`POST /api/webhooks/github`、`POST /api/webhooks/gitlab`；HMAC-SHA256 签名校验，支持 push / PR / Issue 等云端事件；`ping` 不入库，未匹配已注册仓库返回 `200` 且不入库。两个 webhook 路径豁免同源 `Origin` 校验（其余修改类 POST / PATCH / DELETE 仍强制同源 Origin）。公网隧道只需暴露这两个 webhook 路径；密钥在「仓库管理 → Webhook」生成 / 轮换，仅生成时一次性明文显示。

## 7. 安全

- 云端 token 与 webhook 密钥优先存于**系统钥匙串（macOS）**（`security -i` 经 stdin 传值，不进入进程参数）。迁移成功时 `config.json` 不含任何 secret；若钥匙串不可用或迁移跳过，旧 token 暂留 `config.json`（**600**），新 token 写入 `tokens.json`（**600**，原子写入）。token 绝不进入任何响应、日志、错误 message 或事件 detail；Webhook 密钥仅在生成 / 轮换时一次性明文返回。
- 服务仅绑定 **`127.0.0.1`**；Host 白名单 + 修改类请求强制同源 Origin（webhook 两路径除外，其信任锚为 HMAC 签名），防 DNS rebinding 与本机 CSRF。
- 路径穿越防护：拒绝绝对路径、`..`、`\`、NUL、`-` 开头、`.git/` 及符号链接逃逸；git 历史版本走 git tree 校验，ref 仅接受 40 位 SHA。
- 预览 MIME 白名单（文本一律 `text/plain`、图片、PDF，禁 SVG），`nosniff` + `CSP sandbox`；下载走 `attachment`。
- 云端 API 仅访问官方域（`api.github.com` / `gitlab.com`），不跟随重定向。
- 自动化仅允许白名单 **15 款** CLI 智能体，无自定义命令 / shell 入口；`child_process.spawn` 始终 `shell: false`，prompt 仅作为单个 argv 元素（位置参数组以 `--` 终止符隔离）或单个 `--flag=<prompt>` 元素传递，不拆分、不拼接 shell。智能体探测只做 PATH 文件可执行检查（`isFile` + `X_OK`），不执行任何 CLI；日志不含环境变量与 token，但白名单 CLI 以本机用户权限运行且 prompt 不是沙箱，请只调度可信 prompt 与可信仓库。

## 8. 固定测试脚本（唯一验收入口）

```bash
bash scripts/test.sh
```

该脚本是仓库的**唯一验收入口**，其 SHA-256 校验和锁定在 `scripts/test.sh.sha256`；运行前会自校验完整性。**任何代理不得修改 `scripts/test.sh`**；仅当用户本人明确要求时才可修改，且修改后必须重新生成校验和：

```bash
shasum -a 256 scripts/test.sh > scripts/test.sh.sha256
```

## 9. 测试与开发

```bash
npm run ci
```

聚合所有 workspace（shared / backend / frontend）的 lint、typecheck、test、build。

E2E（6 条：页面加载 / 本地仓库注册 / 主题切换 / 用户手册 9 章 / SSE 事件流 / 代码高亮）：

```bash
cd e2e && npx playwright test
```

各阶段 spec 与验收记录见 [`docs/specs/`](docs/specs/) 与 `docs/acceptance-phase-*.md`。
