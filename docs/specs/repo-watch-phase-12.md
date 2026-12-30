# Repo Watch — Phase 12 Spec v2：全局搜索/命令面板 + Dashboard 可视化 + 通知中心 + 设置中心 + Toast/视觉打磨

> 状态：v2，待 codex 审核（连续 3 次 PASS 后方可 dispatch）
> 变更记录：v2 修正验收冒烟查询为 `q=repository-control-app`（`repo-watch` 非已注册仓库）并补充 shared 构建顺序协调点；其余与 v1 一致。
> 依据：用户 2026-12-30 需求「现在还有什么功能可以添加，让这个项目更加完善与美观」→ 用户确认「从 Phase 12 spec 开始」
> 基线：v1.0.0（commit `3eb33f7`，Phase 10e/11 已完成）
> 轨道 A（pi）：`shared/src/api.ts` + `backend/src/**` + 后端/shared 测试
> 轨道 B（codebuddy）：`frontend/**` + `README.md` + `docs/specs/repo-watch-phase-12.md` 外的文档更新

---

## 1. 背景与目标

v1.0.0 已具备本地/云端监控、仓库目录、自动化任务、15 款智能体、Webhook、手册与主题。本阶段补齐体验短板：

1. **全局搜索 + 命令面板（⌘K / Ctrl+K）**：跨仓库、自动化任务、事件搜索；快捷跳转各页面与快捷动作（切换主题、折叠侧边栏）。
2. **Dashboard 可视化**：近 7/30/90 天事件趋势柱状图 + 活动热力条 + 事件分类分布 + 活跃仓库 Top 5（纯 CSS/SVG 自绘，不引入图表依赖）。
3. **通知中心**：顶栏铃铛 + 未读数 + 通知列表；监听 SSE，自动生成云端事件 / 任务失败通知；可开启浏览器桌面通知；通知与偏好持久化在 localStorage。
4. **设置中心 `/settings`**：外观与布局、通知偏好、快捷键说明、关于与数据目录；侧边栏新增「设置」入口。
5. **Toast 全局轻提示**：全局 `ToastProvider` + `useToast`，接入总控制台任务操作与智能体检测刷新（保留既有 inline 错误提示不变）。
6. **视觉打磨**：记忆点状 design token 补齐、focus-visible、过渡动效（遵循 `prefers-reduced-motion`）、卡片 hover、加载骨架、空态与全局控件一致性；不改变既有色彩 token 与 WCAG 对比度。
7. **同步文档**：`README.md` 与站内用户手册 `Manual.tsx` 补充本阶段新功能（保持 9 个 h2 逐字不变与既有断言）。

不修改业务核心语义（监控、调度器、TaskRunner、归档、事件模型、Webhook、镜像、智能体检测规则）。不新增依赖、不升版本号、不修改 `scripts/test.sh` 与 `e2e/**`。

---

## 2. 交付物与边界

### 轨道 A（pi，`shared/` + `backend/`）
```
shared/src/api.ts                       # 新增 SearchResponseSchema / OverviewStatsSchema 及类型导出
backend/src/store/db.ts 或新服务模块     # 只读查询扩展（不改表结构、不做迁移）
backend/src/http/server.ts              # 新增 GET /api/search、GET /api/stats/overview
backend/test/overviewSearch.test.ts     # 新增（端点契约测试）
shared/test/api.test.ts                 # 新增（新 schema 校验测试；若 shared/test 现有命名不同按实际）
```
- **禁止**：改 `frontend/**`、`README.md`、`scripts/test.sh`、`e2e/**`；改数据库表结构/迁移；修改既有端点语义/错误码；改 TaskRunner/调度器/agentRegistry/webhook/mirror/watcher。

### 轨道 B（codebuddy，`frontend/` + 文档）
```
frontend/src/api/endpoints.ts                       # searchAll / getOverviewStats
frontend/src/types/index.ts                         # 仅 re-export 自动获得 shared 新类型；不得重复定义 SearchResponse/OverviewStats
frontend/src/components/CommandPalette.tsx + styles/commandPalette.module.css
frontend/src/components/NotificationBell.tsx + styles/notificationBell.module.css
frontend/src/notifications/NotificationContext.tsx  # 通知列表/偏好/SSE/桌面通知
frontend/src/components/OverviewCharts.tsx + styles/overviewCharts.module.css
frontend/src/toast/ToastContext.tsx + styles/toast.module.css（或 components/ToastHost.tsx）
frontend/src/pages/Settings.tsx + styles/settingsPage.module.css
frontend/src/components/Layout.tsx                  # 挂载 ToastProvider/NotificationProvider/命令面板/铃铛
frontend/src/components/Sidebar.tsx                 # 新增「设置」导航
frontend/src/App.tsx                                # 新增 /settings 路由
frontend/src/pages/Dashboard.tsx                    # 挂载 OverviewCharts
frontend/src/pages/Tasks.tsx、Agents.tsx             # 接入 toast（仅新增成功提示）
frontend/src/theme/tokens.css、styles/global.css 及相关 CSS module # 视觉打磨
frontend/test/fakeTransport.ts                      # 支持 /api/search、/api/stats/overview
frontend/test/routing.test.tsx                      # 仅更新 Layout 全局 SSE 导致的 EventSource 计数断言
frontend/test/manual.test.tsx                       # 仅新增/保留手册断言
frontend/test/commandPalette.test.tsx               # 新增
frontend/test/notifications.test.tsx                # 新增
frontend/test/overviewCharts.test.tsx               # 新增
frontend/test/settingsPage.test.tsx                 # 新增
frontend/test/toast.test.tsx                        # 新增
README.md、frontend/src/pages/Manual.tsx            # 文档同步（保留 9 个 h2/既有锚点/既有断言）
```
- **禁止**：改 `backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json` 依赖、`frontend/src/settings/SettingsContext.tsx` 现有 4 字段与 `repo-watch-settings` 存储结构、`frontend/src/settings/SettingsPanel.tsx` 既有行为（通知偏好走独立 Context 与独立 localStorage key）。不得新增依赖。
- 既有前端测试除 `fakeTransport.ts`、`routing.test.tsx`、`manual.test.tsx` 外**不得修改**（若确需改动须在 `[DEV-DONE]` 说明理由并等 codex 判定）。
- 两轨文件零重叠；轨道 A 须**先**落 `shared/src/api.ts` 新导出（同工作区共享），轨道 B 通过 `frontend/src/types`（re-export `@repo-watch/shared`）使用，禁止重复定义。

---

## 3. 契约（唯一事实来源）

### 3.1 Shared 类型（`shared/src/api.ts`，导出名/字段逐字定稿）

```ts
export const SearchResponseSchema = z.object({
  query: z.string(),
  repos: z.array(RepositorySchema),
  tasks: z.array(TaskSchema),
  events: z.array(EventSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

export const OverviewStatsSchema = z.object({
  days: z.number().int().positive(),
  totals: z.object({
    total: z.number().int().nonnegative(),
    file: z.number().int().nonnegative(),
    git: z.number().int().nonnegative(),
    cloud: z.number().int().nonnegative(),
    task: z.number().int().nonnegative(),
  }),
  daily: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    count: z.number().int().nonnegative(),
  })),
  topRepos: z.array(z.object({
    repoId: z.string().uuid(),
    name: z.string(),
    count: z.number().int().positive(),
  })),
});
export type OverviewStats = z.infer<typeof OverviewStatsSchema>;
```
- `api.ts` 可 `import { TaskSchema } from './task'`（`task.ts` 不反向依赖 `api.ts`，无环）；`index.ts` 已 `export * from './api'` 自动暴露。
- 不修改既有 schema 字段。

### 3.2 后端端点（轨道 A）

#### 3.2.1 `GET /api/search?q=<string>&limit=<1..20>`
- Query 校验（zod）：`q = z.string().trim().min(1).max(100)`；`limit = z.coerce.number().int().min(1).max(20).default(5)`。校验失败（缺失、纯空白、超长、limit 非法）→ `400 VALIDATION_FAILED`（走统一 error handler）。
- 匹配规则（大小写不敏感子串，`%`/`_`/`\` 按字面量处理，不得被当通配符）：
  - `repos`：`services.registry.list(true)`（含已归档）中 `name`、`path ?? ''`、`remoteUrl ?? ''` 任一包含；保持 registry 列表相对顺序；最多 `limit` 条。
  - `tasks`：`taskStore.listTasks()` 中 `name` 或 `prompt` 包含；保持 `createdAt ASC` 顺序；最多 `limit` 条。
  - `events`：全库事件中 `action`、`file_path`、`detail` JSON 文本任一包含；按 `seq DESC`；最多 `limit` 条。包含已归档仓库的事件。
- 响应 `200`：符合 `SearchResponseSchema`，`query` 为 trim 后的查询串（`{ query: trimmed, repos, tasks, events }`）。
- 只读，不改任何状态；GET 不需要 Origin；Host 校验沿用全局 `hostOriginGuard`。

#### 3.2.2 `GET /api/stats/overview?days=<7..90>`
- Query 校验：`days = z.coerce.number().int().min(7).max(90).default(30)`（缺省 30）。非法（如 `0`、`91`、`abc`、小数）→ `400 VALIDATION_FAILED`。
- 时间口径（**服务器本地时区**）：
  - `todayStart` = 服务器当前本地时间当日 00:00:00.000；`tomorrowStart` = 次日 00:00:00.000；
  - `start` = 从 `todayStart` 往前 `days - 1` 天的本地 00:00:00.000；
  - `daily` 恰为 `days` 个元素，按日期从旧到新，最后一项为今天；`date` 为本地日期 `YYYY-MM-DD`；统计 `timestamp ∈ [start, tomorrowStart)` 的事件数，无事件补 0。
- `totals`：**全库全时段**（含窗口外、含已归档仓库事件）各分类计数：`total` = 事件总数，`file`/`git`/`cloud`/`task` 按 `category` 计数，保证 `total === file+git+cloud+task`。
- `topRepos`：全库全时段按 `repoId` 分组计数，仅 `count > 0`；排序 `count DESC`，并列按 `name` 字典序升序、再按 `repoId` 升序；取前 **5** 条；`name` 取 `repos` 表该仓库 `name`，仓库不存在时回退 `repoId` 字符串；包含已归档仓库。
- 响应 `200`：符合 `OverviewStatsSchema`，`days` 为生效值。
- 只读；不新增表/迁移；现有 `/api/repos/:id/events` 等端点行为不变。

### 3.3 前端功能契约（轨道 B）

#### 3.3.1 API 端与 fakeTransport
- `frontend/src/api/endpoints.ts`：
  - `searchAll(client, q: string, limit = 5): Promise<SearchResponse>` → `GET /api/search?q=<encoded>&limit=<n>`；
  - `getOverviewStats(client, days = 30): Promise<OverviewStats>` → `GET /api/stats/overview?days=<n>`；
  - 类型从 `../types` 取（`SearchResponse`、`OverviewStats`）。
- `frontend/test/fakeTransport.ts`：
  - `GET /api/search`：按 §3.2.1 规则基于内存 `repos`/`tasks`/`events` 动态计算并返回 `{ query, repos, tasks, events }`；`q` 缺失/空白/超长或 `limit` 非法 → `400 VALIDATION_FAILED`；支持分页/路径不存在不受影响。
  - `GET /api/stats/overview`：按 §3.2.2 规则基于内存 `events`/`repos` 动态计算（测试可用 `vi.setSystemTime` 固定本地时间）；非法 `days` → `400 VALIDATION_FAILED`。
  - 保持既有所有 fake 路由与响应不变。

#### 3.3.2 命令面板 `CommandPalette`
- 顶栏（`Layout` 的 `.topbarActions` 内）新增触发按钮：`aria-label="打开命令面板"`，显示 `Search` 图标 + 隐藏的文案/快捷键提示（宽屏可见 `⌘K`），可点击打开。
- 全局快捷键：`keydown` 监听 `(metaKey || ctrlKey) && key.toLowerCase() === 'k'` → `preventDefault()` 切换打开/关闭；面板打开时 `Esc` 关闭并把焦点还给触发按钮；面板打开时自动聚焦输入框（`role="dialog"` + `aria-modal="true"` + `aria-label="命令面板"`）。
- 输入框 `aria-label="搜索仓库、任务或事件"`，`placeholder="搜索仓库、任务或事件…"`。
- 空查询（trim 后为空）时：只显示**导航命令**（不调用 `/api/search`）：
  - 概览 `/`、仓库目录 `/repos`、仓库管理 `/manage`、总控制台 `/automation/console`、智能体面板 `/automation/agents`、设置 `/settings`、用户手册 `/manual`；
  - 快捷动作：`切换主题`（在 dark/light 间切换，调用 `setTheme`）、`折叠/展开侧边栏`（调用 `setSidebarCollapsed`）。
- 非空查询：**250ms 防抖**后调用 `searchAll(client, trimmed, 5)`（清空/变更期间需丢弃过期响应）；同时按标签子串匹配过滤导航命令；结果分组展示：
  - 仓库（点击/回车 → `navigate('/repos/<id>')`；显示 `name` 与 `path ?? remoteUrl ?? type`）；
  - 任务（→ `navigate('/automation/console')`；显示 `name` 与 `agent`/`repoId`）；
  - 事件（→ `navigate('/repos/<repoId>')`；显示动作标签 + 文件/详情摘要 + 相对/格式化时间；复用 `eventMeta`/`format` 能力）；
  - 无结果时显示「无匹配结果」；请求失败显示 `role="alert"` 错误文案。
- 键盘：`ArrowDown`/`ArrowUp` 在全部可选项（导航 + 结果）间循环移动并维护 `aria-selected`/高亮；`Enter` 执行当前项；鼠标点击同效。执行后关闭面板并清空查询。
- 测试可注入 `client`（`CommandPaletteProps { client?: ApiClient }`，默认 `apiClient`）；样式使用现有 token，不做新依赖。

#### 3.3.3 Dashboard 可视化 `OverviewCharts`
- `Dashboard` 在统计卡片区块与仓库列表之间渲染 `<OverviewCharts client={client} />`；现有 6 张统计卡与 `useDashboardStats`、刷新按钮行为完全不变（`statCards.test` 既有断言不得破坏）。**`OverviewCharts` 内不得再出现名为「刷新」的按钮**（错误重试按钮文案用「重试」），避免与统计卡「刷新」冲突。
- 拉取 `getOverviewStats(client, days)`，默认 `days=30`；提供 7 / 30 / 90 切换按钮（`aria-pressed`，`data-testid="overview-days-7|30|90"`），切换后重新请求对应 `?days=`。
- 加载时显示骨架/加载态（文本「加载中…」或骨架块，不阻塞统计卡/仓库列表）；失败显示 `role="alert"` 内联提示 + 「重试」按钮，图表降级为错误态，不影响页面其余区块。
- 展示区块 `aria-label="活动趋势"`（`h2` 文案「活动趋势」），包含：
  1. **趋势柱状图**：`data-testid="trend-bars"` 容器 `role="img"` + `aria-label="近 N 天事件趋势"`；为 `daily` 每个日期渲染一个柱子 `data-testid="trend-bar"`，带 `data-date`、`data-count`、`title="${date}：${count} 条"`，高度按 `count / max(count,1)` 映射（0 仍渲染最低高度）；显示最大/总数摘要。
  2. **活动热力条**：`data-testid="heatmap"`，每个日期一个格子 `data-testid="heatmap-cell"`，带 `data-date`、`data-count`、`data-level`（0=0；1=1..25%；2=26..50%；3=51..75%；4=76..100% 相对最大值；全 0 时全为 0 级）；附「少 → 多」图例。
  3. **事件分类分布**：固定 4 行 `data-testid="category-row-file|git|cloud|task"`，显示中文标签（文件/Git/云端/任务）、计数、占 `totals.total` 的百分比（total 为 0 显示 0%），带条形比例。
  4. **活跃仓库 Top 5**：`data-testid="top-repos"`，每项 `data-testid="top-repo-<repoId>"` 显示 `name` 与 `count`；空数组显示空态「暂无仓库活动」。
- 纯 CSS/SVG 实现，无第三方图表库。

#### 3.3.4 通知中心 `NotificationContext` + `NotificationBell`
- 通知模型（前端本地类型即可，不落 shared）：
  ```ts
  interface AppNotification {
    id: string;          // 取 event.id
    eventId: string;     // 去重键
    kind: 'cloud' | 'task';
    title: string;
    body: string;
    timestamp: string;   // event.timestamp
    repoId: string;
    link: string;        // 站内路径
    read: boolean;
  }
  ```
- `NotificationProvider`（在 `Layout` 内、`ToastProvider` 之下挂载，覆盖 `<Outlet />` 与顶栏铃铛）：
  - 挂载时用 `connectEventStream(SSE_URL, ...)` 建立**一条**全局 SSE 连接（卸载时 `close()`；沿用浏览器自动重连语义，不手动重建）。
  - 收到事件时（按去重键 `eventId = event.id` 忽略重复）：
    - `category === 'cloud'` 且偏好 `notifyCloud`（默认 true）→ `kind:'cloud'`；`title = \`云端事件 · ${ACTION_LABELS[event.action]}\``；`body`：PR/Issue 详情 `#${number} ${title}`、cloud_push `` `${ref} · ${commitCount} 个提交` ``，否则 `event.repoId`；`link = /repos/${event.repoId}`。
    - `category === 'task'` 且 `detail.action === 'task_run'` 且 `detail.status` 为 `failed | timeout | skipped` 且偏好 `notifyTaskFailure`（默认 true）→ `kind:'task'`；`title = \`任务${RUN_STATUS_LABELS[detail.status]} · ${detail.taskName}\``（如「任务失败 · 每日资讯」）；`body = \`退出码：${detail.exitCode ?? '—'}\``；`link = '/automation/console'`。
    - `task_run` 为 `success`、非上述事件不生成通知。
  - 状态：`items`（新→旧，最多 50 条）、`unreadCount`、`preferences { browserNotifications, notifyCloud, notifyTaskFailure }`（默认 `{ false, true, true }`）；持久化 `items` 到 localStorage 键 `repo-watch-notifications`，偏好到 `repo-watch-notification-settings`；读取时容忍非法 JSON/非数组/非法字段并逐项回落默认，不抛错。
  - 动作：`markRead(id)`、`markAllRead()`、`clearAll()`、`updatePreferences(patch)`。
  - 浏览器桌面通知：当 `browserNotifications === true` 且 `typeof Notification !== 'undefined'` 且 `Notification.permission === 'granted'` 时，对每条新生成的通知执行 `new Notification(title, { body })`（try/catch 包裹，失败不影响站内通知）；不自动弹权限请求。
- `NotificationBell`（顶栏 `.topbarActions` 内，设置齿轮左侧）：
  - 按钮 `aria-label="通知中心"`，带铃铛图标；`unreadCount > 0` 时显示徽标 `data-testid="notification-badge"`（文案为数字，若 >99 显示 `99+`）；`0` 时徽标不渲染。
  - 点击打开/关闭面板（`role="dialog"` + `aria-label="通知中心"`，非模态浮层但支持 `Esc` 关闭并把焦点还给按钮）；点击外部或再次点击按钮关闭。
  - 面板头部：标题「通知中心」、按钮「全部已读」（无未读时可禁用或可点）、按钮「清空」；列表项 `data-testid="notification-item"` 显示 `title`、`body`、格式化时间；未读项带 `data-unread="true"`；点击项：`markRead(id)` → `navigate(link)` → 关闭面板。空态显示「暂无通知」。
  - 面板底部链接「通知设置」→ `/settings`。
- Provider 放置定稿：`SettingsProvider`/`ThemeProvider` 仍保持在 `AppRoutes` 最外层不变；`ToastProvider`、`NotificationProvider` 放在 `Layout` 内包裹整个 shell（`<ToastProvider><NotificationProvider><div className={styles.shell}>…</div></NotificationProvider></ToastProvider>`），使顶栏的 `CommandPalette`/`NotificationBell`/`SettingsPanel` 与 `<Outlet />` 页面都在两个 Provider 之内。`theme.test`/`settings.test` 只渲染 `SettingsProvider/ThemeProvider/SettingsPanel`，不受影响；页面组件直接渲染（无 Layout）时 `useToast` 走安全 no-op，`Settings` 页测试自行包裹所需 Provider。

#### 3.3.5 设置中心 `/settings`
- `App.tsx` 新增 `<Route path="/settings" element={<Settings />} />`；`Sidebar` 新增 `NavLink to="/settings" aria-label="设置"`（图标 `Settings`，展开显示「设置」，折叠仅图标且保留 `aria-label`；放在「手册」之后，样式与现有 link 一致）。
- `Settings` 页面（`h1` 文案「设置」，根 `data-testid="settings-page"`）：
  1. **外观与布局**：主题（暗色/亮色/跟随系统）、强调色（5 色中文标签）、时间线密度（舒适/紧凑）、侧边栏折叠 checkbox；直接读写 `SettingsContext`，即时生效并持久化到既有 `repo-watch-settings`（标签文案与面板一致，页面内控件 `id` 加 `page-` 前缀避免与面板冲突）。
  2. **通知**：3 个 checkbox —「浏览器桌面通知」「云端事件通知」「任务失败通知」读写 `NotificationContext.preferences`；显示浏览器通知权限状态文案：`不支持`（无 `Notification`）/`未授权`（default）/`已授权`（granted）/`已拒绝`（denied）。打开「浏览器桌面通知」且权限为 `default` 时调用 `Notification.requestPermission()` 并刷新状态（不可用时安全跳过，不抛错）。
  3. **快捷键**：列出 `⌘K / Ctrl+K` 打开命令面板、`Esc` 关闭面板/弹窗、`↑ / ↓` 命令面板选择、`Enter` 执行当前项。
  4. **关于与数据**：显示版本 `Repo Watch v1.0.0`、数据目录说明 `~/.repository-control`、站内用户手册链接 `/manual`。
- 既有 `SettingsPanel`（顶栏齿轮弹窗）保持 4 项控件与行为不变，`settings.test.tsx`/`theme.test.tsx` 不得破坏。

#### 3.3.6 Toast 轻提示
- `ToastProvider` + `useToast()`：`showToast(message, variant?: 'info' | 'success' | 'error')`（默认 `info`）。
- 渲染容器 `data-testid="toast-host"`，`aria-live="polite"`；每条 `role="status"`、`data-variant`；含关闭按钮 `aria-label="关闭通知"`；**4000ms 自动消失**；最多同时 3 条（超出移除最旧）；卸载清理定时器。
- 无 Provider 时 `useToast` 返回安全 no-op（页面单测直接渲染不报错）。
- 接入（**只新增成功 toast，不删除/不改既有 inline 错误、`role="alert"`、按钮文案**）：
  - `Tasks.tsx`：创建成功 → `已创建任务：<name>`；运行成功 → `已开始运行任务：<name>`；归档成功 → `已归档任务：<name>`；取消归档成功 → `已取消归档：<name>`；删除成功 → `已删除任务：<name>`；编辑保存成功 → `已保存任务：<name>`（variant `success`）。
  - `Agents.tsx`：刷新检测成功 → `智能体检测已刷新`（variant `success`）。
- 页面组件测试若直接渲染（无 Layout）走默认 no-op，不要求改既有无 Provider 测试；`toast.test.tsx` 单独测 Provider。

#### 3.3.7 视觉打磨（不破坏既有断言）
- `frontend/src/theme/tokens.css`：允许新增非颜色 token（如 `--space-6: 32px`、`--radius-lg: 14px`、`--shadow-sm`、`--transition-fast`、`--focus-ring`）；**不得修改既有颜色 token 值**；仍禁止 `var()` 链式引用（`theme.test` 的 `not.toContain('var(')` 必须通过）；保持 WCAG 对比度测试通过。
- `frontend/src/styles/global.css`：`button`/`input`/`select`/`a` 的 `:focus-visible` 清晰 outline、平滑 `transition`（颜色/边框/阴影）、`@media (prefers-reduced-motion: reduce)` 关闭动画/过渡、`font-smoothing`、滚动条样式；保持现有基础样式与布局兼容。
- 组件样式打磨：Dashboard/仓库目录卡片 hover 提升（阴影/边框/轻微位移）、统一空态样式、加载态骨架 shimmer（`@keyframes` + `prefers-reduced-motion` 降级）、顶栏按钮/图标按钮 hover、新面板与页面使用现有 token；不得改 DOM 语义/既有 `data-testid`/aria-label 文案导致既有测试失败；`layout.module.css` 保持 `.topbarActions { margin-left: auto }` 且不得出现 `.topbarBrand`（`routing.test` 校验）。
- 不引入动画库/图标库/图表库。

#### 3.3.8 文档同步
- `README.md`：在「Web 界面与功能总览」/「HTTP API / SSE / Webhook」等对应章节补充：命令面板 ⌘K 与全局搜索、Dashboard 活动趋势/热力/分类分布/Top 仓库、通知中心（站内 + 浏览器通知、通知偏好）、`/settings` 设置中心、重点操作 toast；补充新端点 `GET /api/search`、`GET /api/stats/overview`。保留 `backend/test/readme.test.ts` 全部必须字符串（CLI、`--no-open`、`6500`、`REPO_WATCH_HOME`、5 个存储文件、`700`、`600`、`30s`、`5min`、`127.0.0.1`、`bash scripts/test.sh`、`scripts/test.sh.sha256`、`不得修改`、`npm run ci`、`Node.js **≥ 20**`）与 Phase 11 既有内容。
- `Manual.tsx`：保持 9 个 h2 逐字且顺序不变、既有锚点 id、单 h1、无 `<main>`、既有 `manual.test.tsx` 关键词断言全部保留；在「功能说明」补充命令面板/全局搜索、Dashboard 可视化、通知中心与浏览器通知、设置中心 `/settings`；「快速上手」可补充 ⌘K 搜索与通知设置提示。`manual.test.tsx` 可新增对应断言，不得删除既有断言。

---

## 4. 测试计划（必须由对应轨道完成）

### 轨道 A（pi）
- `backend/test/overviewSearch.test.ts`（使用既有 httpRest 测试模式：临时 EventStore/Registry/DB/临时 repo 或直接 `store.append` 构造事件）：
  1. `GET /api/stats/overview` 空库：默认 `days=30`、`daily.length=30` 全 0 且最后一项为今天本地日期、`totals` 全 0、`topRepos=[]`。
  2. 跨仓库/分类/归档/窗口内外事件（固定本地时间为 `new Date(2026, 11, 24, 12, 0, 0)`）：验证 `daily` 窗口计数与本地日期边界（窗口前事件不计入 daily 但计入 totals）、零填充、`totals.total===file+git+cloud+task`、`topRepos` 排序（count DESC、并列 name 升序、repoId 升序）与 top 5 截断、归档仓库计入、缺失仓库名回退 repoId。
  3. `days=7`、`days=90` 生效且 `daily.length` 对应；`days=0/6/91/abc` → 400 `VALIDATION_FAILED`。
  4. `GET /api/search`：q 缺失/空白/超长、limit 非法 → 400；repos 按 name/path/remoteUrl 大小写不敏感命中（含归档）；tasks 按 name/prompt；events 按 action/file_path/detail 命中且 `seq DESC` 截断；`%`、`_` 字面量不扩大匹配；响应 `query` 为 trim 后值且满足 schema。
- `shared/test/api.test.ts`：新 schema 对合法样本 parse 通过、对非法样本（daily 日期格式错、count 负、topRepos count 0/负、totals 缺字段）抛 ZodError。
- `cd backend && npm run typecheck && npm run lint && npm run build && npm test`（需 Node 26 PATH）。

### 轨道 B（codebuddy）
- `fakeTransport.ts` 扩展新端点（见 §3.3.1）。
- `commandPalette.test.tsx`：按钮/⌘K 打开与 Esc 关闭+焦点还原；空查询仅显示导航命令且不请求 `/api/search`；输入触发搜索（等防抖）→ 展示 repos/tasks/events；键盘 ↑↓ Enter 跳转（MemoryRouter location 探测）；`切换主题` 动作；无结果/错误态。
- `overviewCharts.test.tsx`（配合 `Dashboard` 或直接 `OverviewCharts`）：请求 `/api/stats/overview?days=30`；渲染 `trend-bar` 数量=days、`data-count`、`heatmap-cell` 级别、4 个分类行与百分比、topRepos 与空态；切换 `overview-days-7` 请求 `days=7` 并重渲染；错误 → `role="alert"` + 重试；加载态。确保 `statCards.test.tsx` 原样通过（特别是唯一「刷新」按钮）。
- `notifications.test.tsx`：渲染 `NotificationProvider + NotificationBell`（MemoryRouter + FakeEventSource）；emit cloud 事件 → 徽标 1、面板项标题/内容/未读标记；task_run failed → 通知、success 不通知；重复 eventId 去重；点击项跳转并 markRead；全部已读/清空；localStorage 持久化与刷新恢复（重新 render）；非法 localStorage 容错；偏好关闭抑制；`Notification` mock + granted + browserNotifications=true 调 `new Notification`；面板 Esc/焦点。
- `settingsPage.test.tsx`：渲染 `/settings` 各区块 h1/标题/控件；主题/强调色/密度/侧栏切换生效并写 `repo-watch-settings`；通知 3 开关写 `repo-watch-notification-settings` 并显示权限状态；打开浏览器通知触发 `requestPermission`；快捷键与关于/版本/手册链接文案。
- `toast.test.tsx`：`showToast` 渲染 role=status/变体、关闭按钮、4000ms 自动消失（fake timers）、最多 3 条；Tasks/Agents 成功操作触发 toast（至少覆盖 run 与 agents 刷新）。
- 更新 `frontend/test/routing.test.tsx`：Layout 全局通知 SSE 使 AppRoutes 下 EventSource 实例计数由 1 变 2（两个 url 均为 `/api/events/stream`）；断言 RepoDetail 流状态仍正常（emitOpen 到 RepoDetail 实例）。`noRealNetwork.test.tsx` 直接渲染 RepoDetail 仍为 1 个，保持不改。
- 更新 `manual.test.tsx` 新增内容断言（保留既有）。
- 自测：`cd frontend && npm run typecheck && npm run lint && npm run build && npm test`。

### 全量验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` → `bash scripts/test.sh` RESULT: PASS。
2. `cd e2e && npx playwright test` → 6 passed（不得改 e2e）。
3. 重启 daemon（`nohup node backend/dist/cli.js start --no-open`）→ 真实 API 冒烟：
   - `GET /api/stats/overview` 默认 30 天结构合法（daily.length=30、totals 与分类和一致）；`?days=7` length=7；`?days=0` → 400 VALIDATION_FAILED。
   - `GET /api/search?q=repository-control-app` 返回结构合法且 `repos` 含已注册云端仓库 `05ca2/repository-control-app`（当前 `config.json` 中 `name`/`remoteUrl` 命中）；`q` 缺失/空白 → 400；`q=%25` 不 500。注：`repo-watch` 只是包名，不代表已注册仓库，不得作为「必须命中 repos」的冒烟断言。
4. 浏览器走查：Dashboard 显示统计卡 + 「活动趋势」（趋势柱、热力条、分类分布、Top 仓库）且无控制台错误；⌘K/点击打开命令面板，搜索仓库跳转详情；通知铃铛可打开面板（空态或通知列表）；`/settings` 四区块渲染、切换主题即时生效、通知开关持久化刷新后保持；侧边栏「设置」高亮；总控制台触发一次成功操作出现 toast（或单测已覆盖，浏览器至少验证 toast host 存在）；`/manual` 9 章且新增内容存在。
5. 落 `docs/acceptance-phase-12.md` → `git add -A && git commit` + `git push origin main`（不强制打 tag/release，版本号保持 1.0.0）。

---

## 5. 退出标准
1. §3.1–3.3 全部契约实现；`shared/src/api.ts` 新类型单一来源，前端无重复定义。
2. 轨道 A：`npm run typecheck/lint/build/test` 通过，新增 `overviewSearch.test.ts`、`shared/test/api.test.ts` 全过；既有后端测试不改且全过。
3. 轨道 B：`npm run typecheck/lint/build/test` 通过；5 个新测试文件全过；既有测试仅 `fakeTransport.ts`/`routing.test.tsx`/`manual.test.tsx` 可变且有充分理由，其余原样通过。
4. `bash scripts/test.sh` RESULT: PASS；`e2e` 6 passed；真实 API + 浏览器走查通过。
5. 边界：`scripts/test.sh`、`e2e/**` 未改；无新依赖；数据库无表结构变更；`SettingsContext` 4 字段与既有 storage 结构不变；`settings.test.tsx`/`theme.test.tsx`/`statCards.test.tsx`/`noRealNetwork.test.tsx` 等既有核心测试原样通过。
6. 文档 `README.md` 与 `Manual.tsx` 同步且 `readme.test.ts`/`manual.test.tsx`/`e2e` 手册用例通过。

## 6. 非本阶段范围
- 不改 TaskRunner/调度器/智能体白名单/Webhook/镜像/事件模型/归档语义；不做任务运行详情页、Webhook 投递记录、commit diff、PWA、移动端响应式重构（后续 Phase）。
- 不新增后端通知持久化表/端点（通知纯前端本地存储）。
- 不升版本、不发 Release、不改依赖。

## 7. 协调点
- spec 连续 3 次 PASS 后，opencode 同时 dispatch 轨道 A（pi）与轨道 B（codebuddy），明确契约交汇点为 `shared/src/api.ts` 的 `SearchResponse`/`OverviewStats` 与 §3.2 端点 URL/字段；pi 先落 `shared/src/api.ts` 新导出并执行 `cd shared && npm run build` 生成 `shared/dist/index.d.ts`，再写后端测试；codebuddy 用 `../types` 引用，若并行初期尚未看到新类型，先实现 CommandPalette/Notification/Toast/设置页等不依赖新类型的部分，待 shared 构建后再接入 `searchAll`/`getOverviewStats`。
- 两轨各自提交 `[DEV-DONE]` 给 codex，各自连续 3 次 PASS；任一 FAIL 清零重计；均 3/3 后 opencode 验收。
