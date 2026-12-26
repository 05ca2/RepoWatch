# Repo Watch — Phase 6.1 Spec v3：站内用户手册页面

> 状态：v3（已吸收 codex 第 1、2 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 0 v5.1 + Phase 6（UI 升级，同主题体系）+ README.md（事实来源）
> 产出方：codebuddy（前端，单轨）
> 审核者：codex
> v2 变更：页面根容器改 `<section>`（避免嵌套 `<main>`）+ 补 h1（B1）；第 9 章事实来源限定 README+现有 UI 并逐章标注来源（B2）；CLI 子命令口径定死 7 个（B3）；9 个 h2 文案逐字定稿（B4）；并采纳 S1–S3（find 排除 dist/node_modules、深链/aria-current 断言、测试断言清单补全）。
> v3 变更：退出标准 4 用例基线修正（≥68 当前基线 + 新增 manual，13 个测试文件不删减）；命令改完整文本；锚点 ASCII slug。

---

## 1. 目标

在 Web 应用内新增 **用户手册** 页面（路由 `/manual`），所有下载该项目的用户开箱即可翻阅使用说明。**纯前端**，不动 backend/shared/scripts/test.sh。

**事实来源规则**：内容以仓库根 `README.md` 为准，第 9 章可引用应用现有 UI（"仓库管理"页）；**不得引入 README / 现有 UI 之外的事实**。每章标注来源（README §n）。

## 2. 交付物

```
frontend/src/pages/Manual.tsx        # 手册页面（结构化 TSX，见 §4）
frontend/src/App.tsx                 # 新增路由 /manual
frontend/src/components/Sidebar.tsx  # 导航新增"手册"项（BookOpen 图标，aria-label）
frontend/test/manual.test.tsx        # 新增测试
frontend/test/routing.test.tsx       # 同步更新（/manual 用例）
frontend/test/sidebar.test.tsx       # 同步更新（折叠态 label 循环加入"手册"）
```

## 3. 页面与导航

- 路由：`/manual`，挂 `Layout` 下；`App.tsx` 的 `*` 回退不变；`/manual` 深链直接访问/刷新仍渲染手册（SPA 回退已支持）。
- **页面根容器**：`<section data-testid="manual-page">`（**不得用 `<main>`**——Layout.tsx 已渲染 `<main><Outlet/></main>`，再写 `<main>` 会嵌套 main landmark）。
- **标题层级**：页面唯一 `<h1>`「用户手册」；9 个章节标题均为 `<h2>`（逐字文案见 §4）。
- 侧边栏导航项：文案「手册」+ `lucide-react` `BookOpen` 图标；折叠态 icon-only 保留 `aria-label="手册"`；在 `/manual` 下 `aria-current="page"`。
- 复用 Phase 6 设计 token（暗色默认、卡片、间距）。

## 4. 内容（9 个 h2 逐字定稿，每章标注来源）

> h1：「用户手册」。以下 9 个 h2 文案**逐字**如下，测试按此断言：

| # | h2 文案 | 内容 | 来源 |
| --- | --- | --- | --- |
| 1 | 产品简介 | 监控本地 + GitHub/GitLab；JSONL+SQLite；Web 界面 http://127.0.0.1:6500 | README 开头 |
| 2 | 环境要求 | Node.js ≥ 20、npm | README §1 |
| 3 | 安装与构建 | `npm install`、`npm run build` | README §2 |
| 4 | CLI 命令 | **7 个子命令**：`repo-watch start` / `stop` / `status` / `register <path>` / `list [--all]` / `archive <id>` / `rebuild`（`--no-open` 是 start 的变体）；`REPO_WATCH_HOME` 说明 | README §3 |
| 5 | 数据存储 | `~/.repository-control/`（700）；5 文件：`events.jsonl` / `events.db` / `fp-cache.db` / `config.json`（600）/ `repo-watch.pid` | README §4 |
| 6 | 功能说明 | fs 监听（chokidar）+ git 轮询 30s + 云端轮询 5min（GitHub/GitLab PAT）+ REST/SSE | README §5 |
| 7 | 安全说明 | token 仅存 config.json（600）；仅监听 127.0.0.1；路径穿越防护；MIME 白名单；仅官方 API 域 | README §6 |
| 8 | 测试说明 | `bash scripts/test.sh` 唯一验收 + SHA-256 锁定；`npm run ci` | README §7+§8 |
| 9 | 快速上手 | ① `repo-watch register <本地仓库路径>`；② 浏览器打开 http://127.0.0.1:6500 查看事件流/文件浏览；③ 云端：在应用「仓库管理」页添加 GitHub/GitLab PAT（**现有 UI 事实**），token 仅存 config.json（600） | README §3/§6 + 应用 UI |

- 命令用 `<code>`，表格用 `<table>`，标题配 ASCII slug `id`（如 `manual-cli`、`manual-storage`），避免中文 id 编码问题；锚点目录可选。

## 5. 约束

- **零新依赖**（不引入 markdown 解析器）。
- 内容与 README 一致；README 后续更新时本页同步（Manual.tsx 顶部注释标注来源）。
- 不改 backend/、shared/、scripts/test.sh；沿用 Phase 6 主题 token 与可访问性规范。

## 6. 退出标准（可测）

1. **路由与导航**：routing 测试含 `/manual` 用例（按现有 name-based 查询风格，不写死链接总数）；侧边栏「手册」项存在；折叠态 `aria-label="手册"`（sidebar.test 的 label 循环加入"手册"）；`/manual` 下 `aria-current="page"`。
2. **内容断言**（manual.test）：`data-testid="manual-page"` 渲染；唯一 `<h1>`「用户手册」；9 个 h2 逐字存在（§4 表第 2 列文案）；数据存储章节含 5 个文件名；CLI 章节含 7 个**完整命令文本**（`repo-watch start`、`repo-watch stop`、`repo-watch status`、`repo-watch register`、`repo-watch list`、`repo-watch archive`、`repo-watch rebuild`）；测试章节含 `bash scripts/test.sh` 与 `npm run ci`；含 `REPO_WATCH_HOME`。
3. **构建与边界**：`npm run build`/`typecheck`/`lint` 全过；`bash scripts/test.sh` 全绿（脚本自校验通过）；`find backend shared scripts -type f -newermt "<dispatch 时间>" ! -path "*/node_modules/*" ! -path "*/dist/*"` 为空。
4. **既有测试**：既有 **13 个前端测试文件**（9 既有 + Phase 6 新增 4 个：theme/settings/statCards/sidebar）不删减；**用例总数 ≥ 68（Phase 6 后当前基线）+ 新增 manual 用例数（只增不减）**；routing/sidebar 测试同步更新。
5. **阶段验收（opencode）**：`repo-watch start` 后浏览器访问/刷新 `/manual` 深链，手册内容完整、暗色主题正常、侧边栏高亮；验收后停 daemon 并释放 6500。

## 7. 非本阶段范围（禁止）

- 后端、Webhook（Phase 7）、手机 App（Phase 8）、E2E/钥匙串（Phase 9）
- 修改 `scripts/test.sh`
