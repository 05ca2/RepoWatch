# Repo Watch — Phase 6 Spec v2：Web 界面颜值与个性化（二段开发·第 1 阶段）

> 状态：v2.1（已吸收 codex 第 1、2 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 0 v5.1（MVP 已交付）+ 二段开发计划（Phase 6→7→8→9）
> 产出方：codebuddy（前端，单轨）
> 审核者：codex
> v2 变更：统计口径写死（B1）；data-theme/data-accent DOM 契约定死（B2）；单一 SettingsProvider source of truth + localStorage schema（B3）；侧边栏布局契约与可测约定（B4）；对比度可测化 + 删"不丢焦点"硬约束（B5）；三条不可验退出标准改为可执行核验（B6）；并采纳 8 条非阻塞建议（具名 import、aria、防闪白、既有样式改造、受影响测试清单、action→图标全映射、测试文件命名、color-scheme）。
> v2.1 变更：stat-today 改为挂载时快照、Dashboard 不接 SSE（D1）；密度断言定死 data-density 属性（D2）；tokens 暗色默认写 :root、颜色禁 var() 链式引用、设置面板 dialog a11y、stat-today 测试用 vi.setSystemTime、fake 数据含 archived 仓库。

---

## 1. 本阶段范围

Web 界面视觉升级与个性化，**纯前端**，不动后端、不动 `scripts/test.sh`、不改 `shared/`。三块：

1. **视觉主题**：暗色默认 + 亮/暗/跟随系统；统一设计 token。
2. **信息可视化**：事件类型色彩语义 + 图标 + 卡片式时间线 + Dashboard 统计卡片。
3. **个性化**：theme/accent/侧边栏折叠/时间线密度，存 localStorage。

## 2. 交付物（frontend/，含既有文件改造）

```
frontend/src/
├── theme/
│   ├── tokens.css        # CSS 变量（暗色默认 + light 覆盖 + [data-accent=*] 映射）
│   ├── ThemeProvider.tsx # 只做派生/副作用：读 SettingsContext，设 <html data-theme>/<html data-accent>/color-scheme
│   └── useTheme.ts
├── settings/
│   ├── SettingsContext.tsx # 唯一 source of truth：4 项偏好 + localStorage 读写（含容错）
│   └── SettingsPanel.tsx   # 设置面板（右上角齿轮 aria-label="打开设置"）
├── components/
│   ├── EventItem.tsx / EventList.tsx   # 卡片化 + data-tone + 图标
│   ├── StatCard.tsx        # 统计卡片（data-testid）
│   ├── Sidebar.tsx         # 可折叠侧边栏（替换顶部 nav）
│   └── Layout.tsx          # 布局整合
├── pages/
│   ├── Dashboard.tsx       # 统计卡片 + 精修仓库卡片 + 时间线
│   └── RepoDetail.tsx      # 事件流样式同步
└── styles/                 # 【必改】既有 global.css（:root{color-scheme:light} 硬编码浅色）与 *.module.css token 化
frontend/test/
├── theme.test.tsx / settings.test.tsx / statCards.test.tsx / sidebar.test.tsx  # 新增
└── （既有 9 文件同步更新，保留原断言语义）
```

## 3. 设计规范

### 3.1 设计 token
- 语义变量：`--bg`、`--bg-elevated`、`--text`、`--text-muted`、`--border`、`--accent`、`--radius`、`--space-*`、`--shadow`。
- **暗色默认**（`:root` 即 dark 值，**不依赖 `[data-theme="dark"]` 选择器**，避免首屏 data-theme 未设前无 token）；`[data-theme="light"]` 覆盖；`color-scheme` 随 data-theme 同设（dark/light）。
- 强调色：`<html data-accent="blue|green|purple|orange|cyan">`（默认 blue），tokens.css `[data-accent=…]` 映射 `--accent`。
- 设置面板 a11y：`role="dialog"` + `aria-modal`、Esc 关闭、关闭后焦点回齿轮按钮。

### 3.2 事件类型色彩语义 + action→图标完整映射（lucide-react 具名 import）
| category | action | 色（data-tone） | 图标 |
| --- | --- | --- | --- |
| file | add | `add`（绿） | `FilePlus` |
| file | modify | `modify`（蓝） | `FilePen` |
| file | delete | `delete`（红） | `Trash2` |
| file | rename | `rename`（橙） | `ArrowRightLeft` |
| git | commit | `git`（紫） | `GitCommit` |
| git | push | `git` | `GitBranch` |
| git | pull | `git` | `GitPullRequest` |
| git | fetch | `git` | `Download` |
| git | merge | `git` | `GitMerge` |
| git | branch | `git` | `GitBranch` |
| git | tag | `git` | `Tag` |
| cloud | cloud_push | `cloud`（青） | `CloudUpload` |
| cloud | pr_open | `cloud` | `GitPullRequest` |
| cloud | pr_merge | `cloud` | `GitMerge` |
| cloud | pr_close | `cloud` | `GitPullRequestClosed` |
| cloud | issue_open | `cloud` | `CircleDot` |
| cloud | issue_close | `cloud` | `CircleCheck` |
- 事件项上 `data-tone="<tone>"`（**不用 CSS Modules 哈希类名**，测试据此断言）。

### 3.3 个性化设置（单一 SettingsProvider）
- **localStorage schema**（键 `repo-watch-settings`，JSON）：
  ```ts
  { theme: "dark"|"light"|"system", accent: "blue"|"green"|"purple"|"orange"|"cyan",
    sidebarCollapsed: boolean, timelineDensity: "comfortable"|"compact" }
  ```
- **默认**：`{ theme:"dark", accent:"blue", sidebarCollapsed:false, timelineDensity:"comfortable" }`。
- **容错**：非法 JSON / 未知 theme / 未知 accent / 非布尔 / 缺字段 → 对应回落默认，**不抛错**；localStorage 只由 SettingsProvider 读写，ThemeProvider 只读。
- 设置面板：右上角齿轮（`aria-label="打开设置"`）→ 面板内 4 项控件即时生效。

## 4. 功能细节与口径（写死）

### 4.1 Dashboard 统计卡片（data-testid：stat-total/stat-today/stat-file/stat-git/stat-cloud/stat-repos）
- **数据口径**（前端聚合，不改后端；仅统计**活跃（非 archived）**仓库）：
  - `stat-total` 总事件数 = Σ 每活跃仓库 `GET /api/repos/:id/events?pageSize=1` 的 `total`。
  - `stat-today` 今日事件数 = Σ 每活跃仓库 `GET /api/repos/:id/events?from=<本地时区当日 00:00 的 ISO>&pageSize=1` 的 `total`（**本地时区**，非 UTC；测试用 `vi.setSystemTime` 固定时间避免跨日漂移）。
  - `stat-file/stat-git/stat-cloud` = Σ 每活跃仓库 `GET /api/repos/:id/events?category=file|git|cloud&pageSize=1` 的 `total`。
  - `stat-repos` 仓库数 = **两个数**：活跃数 + 归档数（`GET /api/repos?includeArchived=1` 拆分），显示"活跃 N · 归档 M"。
- **刷新策略（定死，不引入 SSE）**：统计卡为**挂载时快照**——组件挂载时按上述口径拉取计算；Dashboard **不接 SSE**（避免影响 routing/noRealNetwork 既有测试与 SSE 建连窗口漏数问题）。提供"刷新"按钮手动重拉；仓库列表变化（注册/归档）后重新拉取。**不做 SSE 增量 +1**（从必做中删除）。
- **请求预算**：每活跃仓库 5 次（1 总 + 1 今日 + 3 分类），N 仓库 = 5N；**失败降级**：单卡请求失败时该卡显示 `-`，不阻塞其余卡与页面。
- fake transport 期望数据（对齐 frontend/test/fakeTransport.ts 的 category/from/pageSize/total 支持），**含一个 archived 仓库**（断言其事件不计入），供退出标准 5 逐值断言。

### 4.2 时间线与侧边栏
- 时间线卡片化：每事件一张卡（图标 + 标题 + 描述 + 时间 + 仓库名）；rename 显示 `oldPath → newPath`；commit 显示短 hash（前 7 位）+ message。
- **密度（断言方式定死）**：EventList 容器 `data-density="comfortable|compact"`（**不断言行高/间距**，jsdom 不计算布局）；`compact` 时样式收紧间距（视觉生效，测试以 `data-density` 属性为准）。
- **侧边栏替换顶部 nav**：`<aside data-collapsed="true|false">`；展开态保留 `<nav aria-label="主导航">` 与两个链接文本（概览 / 仓库管理）；折叠态**只留图标**且每个链接必须有 `aria-label`（概览 / 仓库管理），路由高亮 `aria-current`。

### 4.3 防闪白（可选但建议）
- index.html 内联首屏前读 localStorage 设 `<html data-theme>` 与 `color-scheme`，避免暗色默认下首屏闪白。

## 5. 约束与边界

- **纯前端**：不改 `backend/`、`shared/`、`scripts/test.sh`（已锁定）。
- **依赖**：仅新增 `lucide-react`（具名 import，tree-shaking；允许更新根 package-lock.json）；其余零新依赖。
- **可访问性**：纯装饰图标 `aria-hidden`；icon-only 按钮必须有 `aria-label`。
- 既有前端测试（api/eventList/eventStream/fileBrowser/noRealNetwork/repoDetail/reposManage/routing/syncStatus 共 9 文件）同步更新但**保留原断言语义**、**不得删测试降低覆盖**。

## 6. 退出标准（Exit Criteria，可测）

1. **构建与边界**：`npm run build`/`typecheck`/`lint` 全过；`bash scripts/test.sh` 全绿（脚本自校验通过）；**核验方式**（仓库无 commit，git 无法比对）：`find backend shared scripts -newermt "<dispatch 时间>" -type f` 输出为空。
2. **主题**：默认暗色（挂载即 `data-theme="dark"`）；切换 light/dark/system 即时生效；**system 跟随**（mock `window.matchMedia` + 派发 change 断言解析为 dark/light）；"刷新后保持"以 **unmount + 重新 render（重建 Provider）** 模拟断言。
3. **强调色**：切换预设 → `<html data-accent="<名>">` 变化（**断言 data-accent 属性**，不断言 CSS 变量，因 jsdom 不算 CSS 变量）。
4. **事件色彩**：6 类 tone 渲染正确（断言 `data-tone` 与图标组件名）；rename 显示 old→new、commit 显示短 hash。
5. **统计卡片**：注入 fake transport（**含一个 archived 仓库**），断言 6 个数值（stat-total/stat-today/stat-file/stat-git/stat-cloud/stat-repos）与口径一致（总/今日/分类/活跃·归档），archived 仓库事件**不计入**；单卡失败显示 `-`；stat-today 用 `vi.setSystemTime` 固定本地时区时间。
6. **偏好持久化**：修改 4 项偏好 → localStorage `repo-watch-settings` 更新；非法 JSON/未知值回落默认不抛错；重建 Provider 后恢复；**切到 compact → EventList `data-density="compact"` 变化**。
7. **侧边栏**：折叠/展开 `data-collapsed` 切换；折叠态 icon-only（有 aria-label）、展开态有文本；路由高亮 `aria-current`。
8. **既有测试**：9 个既有测试文件仍在；vitest 用例总数 **≥ 50（只增不减，当前 50）**；新增 theme/settings/statCards/sidebar 测试覆盖退出标准 2–7。
9. **对比度（可测）**：单测解析 tokens.css 计算 WCAG 对比度，断言 dark 与 light 两套下 `--text` on `--bg`、`--text-muted` on `--bg` 均 ≥ 4.5:1（只测主体两组）。**tokens.css 颜色一律写 hex/rgb 字面量，禁止 `var()` 链式引用**，保证解析器可计算。
10. **阶段验收（opencode 执行并留痕）**：`repo-watch start` 后浏览器查看 **Dashboard / ReposManage / RepoDetail** 三页，暗色主题 + 统计卡片 + 事件色彩 + 设置面板 + 侧边栏折叠正常，结论写入验收记录（同 Phase 5 模式）。

## 7. 非本阶段范围（禁止）

- 后端改动、Webhook（Phase 7）、手机 App（Phase 8）、E2E/钥匙串（Phase 9）
- 修改 `scripts/test.sh`

## 8. 协调点

- codebuddy 单轨完成，发 `[DEV-DONE]` 给 codex，3 连 PASS 后 opencode 跑 `bash scripts/test.sh` 验收。
- 完成后 opencode 出 Phase 7 spec（Webhook）。
