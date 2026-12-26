# Repo Watch Frontend

Phase 6.1 界面版本：Vite + React 18 + TypeScript SPA（三页面真实 API + SSE + 云端集成 + 主题/个性化 + 站内用户手册）。

## 样式方案

本前端统一使用 **CSS Modules**（`*.module.css`）+ 全局基础样式 `src/styles/global.css` + 设计 token `src/theme/tokens.css`，不引入 Tailwind。

## 主题与个性化（Phase 6）

- `src/theme/tokens.css`：暗色为默认主题（`:root` 即暗色值，不依赖 `[data-theme="dark"]`），`[data-theme="light"]` 覆盖；`[data-accent=blue|green|purple|orange|cyan]` 映射强调色；颜色一律 hex/rgb 字面量（禁止 `var()` 链式引用，保证对比度单测可解析）；`color-scheme` 随主题设置。
- `src/theme/ThemeProvider.tsx` + `useTheme.ts`：只读 `SettingsContext`，派生实际主题（`system` 解析为 dark/light 并监听 `matchMedia` change），把 `data-theme` / `data-accent` / `color-scheme` 写到 `<html>`。`index.html` 内联首屏脚本读 localStorage 预设，避免暗色默认闪白。
- `src/settings/SettingsContext.tsx`：唯一 source of truth（`theme`/`accent`/`sidebarCollapsed`/`timelineDensity`），localStorage 键 `repo-watch-settings`，`parseSettings` 对非法 JSON/未知值/缺字段逐项回落默认且不抛错；localStorage 仅由 SettingsProvider 写入。
- `src/settings/SettingsPanel.tsx`：右上角齿轮（`aria-label="打开设置"`）打开 `role="dialog"` + `aria-modal="true"` 面板，4 项控件即时生效，Esc 关闭并把焦点还给齿轮按钮。
- `src/components/Sidebar.tsx`：替换顶部 nav 的可折叠侧边栏（`<aside data-collapsed="true|false">`），展开态显示图标+文本，折叠态 icon-only 且链接保留 `aria-label`，路由高亮由 `NavLink` 的 `aria-current="page"` 提供。
- 事件色彩语义与图标：`src/utils/eventMeta.ts` 提供 17 种 action → `data-tone`（add/modify/delete/rename/git/cloud）与 lucide-react 具名图标映射；`EventItem` 卡片化（图标 + 标题 + 描述 + 时间 + 仓库名），`EventList` 容器带 `data-density="comfortable|compact"`。
- Dashboard 统计卡片：`useDashboardStats` 挂载时快照聚合（不接 SSE），仅统计活跃仓库，每活跃仓库 5 次 `pageSize=1` 请求（总/今日/file/git/cloud），`stat-repos` 为「活跃 N · 归档 M」；单卡失败显示 `-`，提供「刷新」按钮手动重拉。
- 测试：`test/theme.test.tsx`（主题/强调色/system 跟随/持久化/tokens.css WCAG 对比度）、`test/settings.test.tsx`（偏好持久化/容错/面板 a11y/密度）、`test/statCards.test.tsx`（6 数值口径/归档排除/失败降级/刷新）、`test/sidebar.test.tsx`（折叠/aria-current）；`test/setup.ts` 在 Node 26 未提供 `window.localStorage` 时补内存实现。

## 脚本

- `npm run dev` — Vite 开发服务器（`/api` 代理到 `http://127.0.0.1:6500`，`changeOrigin: true`）
- `npm run lint` — ESLint（`--max-warnings=0`）
- `npm run typecheck` — `tsc --noEmit`（前置：`npm run build -w @repo-watch/shared`）
- `npm run test` — vitest + React Testing Library
- `npm run build` — `vite build`

## 数据层（Phase 3）

- 类型统一经 `src/types/index.ts` 从 `@repo-watch/shared` **仅 `import type` / `export type *`** 引入（不引 shared 运行时值/zod schema，避免 CJS 包进入 Vite 构建）；运行时常量（`PREVIEW_LIMIT_BYTES`、`COMMIT_SHA_REGEX`、`SSE_URL`）定义在 `src/constants.ts`。
- `src/api/client.ts` 保留依赖注入 `Transport`，默认 `fetchTransport`（开发经 Vite proxy，生产同源）；`src/api/endpoints.ts` 映射 Phase 0 §5 全部端点；`src/api/errors.ts` 统一 `ApiClientError` 与固定错误码文案。
- `src/api/sse.ts` + `src/hooks/useEventStream.ts`：原生 `EventSource('/api/events/stream')`，出错不 close/重建（浏览器自动重连带 `Last-Event-ID`），hook 记录 `lastSeq` 并按 `seq` 去重；新事件仅匹配当前筛选且处于第一页时插入顶部，否则累计"有新事件"计数。
- Dashboard 全局时间线：Phase 0 无全局事件端点，按每仓库 `pageSize=5` 取回按 `timestamp` 合并（`useGlobalTimeline` 注释标注）。
- 测试使用注入的 fake transport / stub `fetch` / stub `EventSource`，不启真实 server、不占端口；不引入 `@tanstack/react-query`、`msw` 等新依赖。
- ReposManage 云端区（Phase 4）：无凭据时引导保存凭据；保存后自动 `GET /api/cloud/repos?platform=` 拉取并按 `name` 排序，已注册（`cloudId`/`remoteUrl`/`name` 匹配活跃仓库）置灰禁用，勾选后逐个 `POST /api/repos` 注册；错误文案覆盖 `CREDENTIAL_NOT_FOUND`（先添加凭据）、`CREDENTIAL_INVALID`（token 失效，请删除重加）、`CLOUD_RATE_LIMITED`（上游限流，稍后重试，可附 `details.retryAfterMs` 秒数）、`FORBIDDEN`（权限不足）、`VALIDATION_FAILED`（输入格式有误）。token 输入框 `type="password"`、仅存组件内存 state、不写 localStorage、不打印日志。
- `components/SyncStatus.tsx`：统一展示 `lastSyncedAt` 与 `watcherState`（Dashboard 卡片、RepoDetail 头部）；云端仓库（github/gitlab）额外显示"云端轮询"标签。
- `components/EventItem.tsx`：云端事件渲染 `cloud_push`（ref / 哈希 / 提交数 / 推送者）与 `pr_*`/`issue_*`（编号 / 标题 / 作者 / 外链上游 URL）。

## 站内用户手册（Phase 6.1）

- `src/pages/Manual.tsx`（路由 `/manual`，侧边栏「手册」项，`BookOpen` 图标）：根容器 `<section data-testid="manual-page">`，唯一 `<h1>用户手册</h1>` + 9 个 `<h2>` 章节（逐字文案见 `docs/specs/repo-watch-phase-6.1.md` §4），章节锚点为 ASCII slug（`manual-intro` … `manual-quickstart`）。
- 内容事实来源仅限仓库根 `README.md`（§1–§8）与应用现有「仓库管理」页 UI；README 更新时同步本页（`Manual.tsx` 顶部注释标注来源）。零新依赖，样式复用 Phase 6 设计 token。
