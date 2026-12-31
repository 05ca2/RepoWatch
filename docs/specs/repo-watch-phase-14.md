# Repo Watch — Phase 14 Spec v1：英文版（Web 双语 + 站内用户手册英文版 + README 英文版 + Release 英文说明）

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch）
> 基线：v1.0.0 + Phase 13（commit `adf41ac` / 规则记录 `a462c5e`）
> 轨道：**单轨 B（codebuddy）**：`frontend/**` + `README.md` + `README.en.md`；本阶段无后端/shared 代码变更（后端错误码/响应结构语言中立，前端按 code 本地化）；opencode 负责全量验收与 GitHub Release 双语更新
> 验收：opencode（固定 `scripts/test.sh` + e2e + 真实 API/浏览器走查 + `docs/acceptance-phase-14.md` + Release 更新）

---

## 1. 背景与目标

用户要求：**给 README、Release、站内用户手册和本地网站都添加英文版（站内可在设置中切换语言）**。

本阶段交付完整双语（简体中文 + English）：

1. **本地网站全站双语**：`/settings` 新增语言选择（简体中文 / English），持久化；切换后整个 Web 界面（所有页面、组件、错误提示、Toast、状态/分类/动作标签、aria-label、空态等用户可见文案）即时切换为对应语言。**默认语言保持简体中文**，既有中文文案逐字不变，保证既有测试与 e2e 行为不变。
2. **站内用户手册英文版**：`/manual` 按当前语言渲染中文（现状不变）或英文完整手册（9 章、同锚点、同结构、单 h1、无 `<main>`）。
3. **README 英文版**：新增 `README.en.md`（完整英文翻译），`README.md` 顶部提供语言互链。
4. **Release 英文版**：验收阶段由 opencode 更新 GitHub Release `v1.0.0` 说明为中英双语（含 Phase 12/13/14 内容）。

不改变后端 API、错误码、数据库结构、任务/Webhook 语义；不新增依赖；版本保持 `1.0.0`；不修改 `scripts/test.sh` 与 `e2e/**`；不修改既有测试文件（只新增测试文件）。

---

## 2. 交付物与边界

### 单轨 B（codebuddy，`frontend/**` + 文档）
```
frontend/src/i18n/LanguageContext.tsx     # 新建：Language 类型/parseLanguage/LANGUAGE_STORAGE_KEY/LanguageProvider/useI18n/t/getActiveLanguage/setActiveLanguage
frontend/src/i18n/messages.ts             # 新建：zh/en 字典（键集合一致）
frontend/src/App.tsx                      # 用 LanguageProvider 包裹应用
frontend/src/pages/Settings.tsx           # 新增语言选择器（/settings）+ 全页双语
frontend/src/pages/Manual.tsx             # 按语言渲染：zh 保持现状 JSX；en 渲染英文手册
frontend/src/pages/ManualEn.tsx           # 新建：英文手册（9 章、同锚点）
frontend/src/pages/Dashboard.tsx          # 双语
frontend/src/pages/RepoCatalog.tsx        # 双语
frontend/src/pages/RepoDetail.tsx         # 双语
frontend/src/pages/ReposManage.tsx        # 双语（含 Webhook 投递历史结果/摘要）
frontend/src/pages/Tasks.tsx              # 双语
frontend/src/pages/Agents.tsx             # 双语
frontend/src/pages/RunDetail.tsx          # 双语（含耗时单位）
frontend/src/components/Sidebar.tsx       # 双语（导航/折叠按钮/aria-label）
frontend/src/components/Layout.tsx        # 双语（如有可见文案）
frontend/src/settings/SettingsPanel.tsx   # 双语（不要求新增语言控件）
frontend/src/components/CommandPalette.tsx# 双语
frontend/src/components/NotificationBell.tsx # 双语
frontend/src/components/StarPrompt.tsx    # 双语
frontend/src/components/OverviewCharts.tsx# 双语
frontend/src/components/EventItem.tsx     # 双语
frontend/src/components/EventList.tsx     # 双语
frontend/src/components/FilePreview.tsx   # 双语
frontend/src/components/FileTree.tsx      # 双语
frontend/src/components/StatusBadge.tsx   # 双语
frontend/src/components/SyncStatus.tsx    # 双语
frontend/src/components/StatCard.tsx      # 双语
frontend/src/utils/format.ts              # 动作/分类/运行状态/触发/cron/尚未同步 双语
frontend/src/api/errors.ts                # ERROR_MESSAGES/errorMessage/toApiClientError 双语
frontend/src/viewModel.ts                 # 可见文案双语（如有）
frontend/src/notifications/NotificationContext.tsx # 通知/Toast 文案双语
frontend/src/hooks/useDashboardStats.ts、useEvents.ts、api/sse.ts、api/endpoints.ts、constants.ts、toast/ToastContext.tsx # 如有用户可见文案则双语
frontend/test/i18n.test.tsx               # 新建
frontend/test/manualEn.test.tsx           # 新建
README.md                                 # 顶部语言互链 + Phase 14 说明（保留 readme.test.ts 必含字符串）
README.en.md                              # 新建：完整英文版 README
```
- **禁止**：改 `backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 依赖与版本；改任何既有测试文件（`settings.test.tsx`/`settingsPage.test.tsx`/`manual.test.tsx`/`tasks.test.tsx`/`webhook.test.tsx`/`reposManage.test.tsx`/`routing.test.tsx`/`noRealNetwork.test.tsx` 等一律原样保留）；新增依赖；把语言字段写入 `repo-watch-settings`（必须使用独立 key `repo-watch-language`，避免破坏既有 `settings.test.tsx`/`settingsPage.test.tsx` 的精确持久化断言）；修改 zh 默认文案（必须与现网逐字一致）；修改后端 API/错误码/数据模型。

---

## 3. 契约（唯一事实来源）

### 3.1 语言状态与 i18n 基础设施（`frontend/src/i18n/`）

`frontend/src/i18n/LanguageContext.tsx` 必须导出：
```ts
export type Language = 'zh' | 'en';
export const DEFAULT_LANGUAGE: Language = 'zh';
export const LANGUAGE_STORAGE_KEY = 'repo-watch-language';
export function parseLanguage(raw: string | null): Language; // 仅 'en' → 'en'，其余（null/非法/缺省）→ 'zh'
export interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}
export const I18nContext: React.Context<I18nContextValue>;
export function LanguageProvider({ children }: { children: ReactNode }): JSX.Element;
export function useI18n(): I18nContextValue;
export function getActiveLanguage(): Language;
export function setActiveLanguage(language: Language): void;
```
- 默认 context 值：`language: 'zh'`、`setLanguage` no-op、`t` 使用 zh 字典（无 Provider 的既有单测保持中文行为）。
- `LanguageProvider`：
  - 初始值 `parseLanguage(localStorage.getItem('repo-watch-language'))`（try/catch，异常回落 `zh`）。
  - 切换语言时同步写 `localStorage['repo-watch-language'] = language`（异常忽略），并同步调用 `setActiveLanguage(language)`；渲染时保证 `getActiveLanguage()` 与当前 `language` 一致。
  - 设置 `document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'`。
  - 通过 context 提供 `{ language, setLanguage, t }`；语言切换后所有消费者重渲染，无需刷新页面。
- `frontend/src/i18n/messages.ts` 导出 `messages: Record<Language, Record<string, string>>`：
  - zh 与 en 键集合完全一致、值均为非空字符串；`t(key, vars)` 查找当前语言字典，缺失回退 zh 字典，再缺失回退 key 本身；支持 `{name}` 占位符替换（`vars` 值为 string/number）。
  - zh 字典中的中文文案必须与改造前界面逐字一致（保证既有测试断言不变）；en 为自然英文。
- `App.tsx`：`AppRoutes` 外层包裹 `<LanguageProvider>`（位于 `SettingsProvider` 外层或内层均可，但必须覆盖所有路由页面、`Layout` 内组件、`Manual`、`Settings`）。既有 `AppRoutes` 导出名与路由结构不变。
- 非 React 模块（`format.ts`、`errors.ts`、`viewModel.ts`）通过 `getActiveLanguage()` 读取当前语言（Provider 同步维护），保证组件内调用 `errorMessage(...)`、`describeCron(...)` 等随语言切换返回对应语言文案。

### 3.2 设置页语言切换（`/settings`）

- `Settings.tsx` 的「外观与布局」区块新增一个字段（放在主题/强调色/密度/侧边栏折叠附近，顺序不限）：
  - 标签：zh `语言` / en `Language`；`<select id="page-settings-language">`（`label htmlFor` 关联，测试用 `getByLabelText('语言')` / `getByLabelText('Language')` 可定位）。
  - 选项固定：`value="zh"` 文案 `简体中文`；`value="en"` 文案 `English`（两个语言下选项文案均保持原生名称）。
  - `value={language}`，`onChange` 调用 `setLanguage(event.target.value as Language)`。
- 语言持久化使用 `repo-watch-language`；**不得**写入 `repo-watch-settings`（既有 settings 持久化测试精确断言 JSON 字段）。
- `/settings` 页面全部可见文案（h1、lead、4 个 section 标题与 `aria-label`、字段标签、选项、checkbox、通知权限状态、快捷键说明、关于与数据、链接文案）使用 `t`，zh 与现网逐字一致，en 为对应英文；h1 en 为 `Settings`，4 个 section 标题 en 为 `Appearance & Layout` / `Notifications` / `Shortcuts` / `About & Data`，链接 en 为 `View User Manual`。
- `SettingsPanel.tsx`（右上角齿轮弹层）**不新增**语言控件，但其全部可见文案（按钮 aria-label、标题、字段标签、选项、checkbox）随语言切换；zh 与现网逐字一致。

### 3.3 全站双语覆盖要求

所有用户可见文案必须随语言切换（zh 逐字保持现状，en 无残留中文）：
- 覆盖 §2 清单中的所有页面与组件：标题、说明、按钮、字段标签、`<option>`、placeholder、`aria-label`、`title`、空态、加载态、错误/`role="alert"` 文案、Toast、通知文案、状态徽标、筛选/排序选项、计数文案、分页/刷新/重试/复制/取消/清空等动作文案、耗时/时间文案。
- `format.ts`：
  - `ACTION_LABELS` / `CATEGORY_LABELS` / `RUN_STATUS_LABELS` / `TRIGGER_LABELS` / `CRON_PRESETS` 在 en 下返回英文（如 Add/Modify/Delete/Rename/Commit/Push/Pull/Fetch/Merge/Branch/Tag/Cloud Push/PR Opened/PR Merged/PR Closed/Issue Opened/Issue Closed/Task Run；File/Git/Cloud/Task；Running/Success/Failed/Timeout/Skipped；Schedule/Manual；Every day at 8:00 / Every hour / Every 5 minutes / Weekdays at 9:00）。
  - `describeCron(cron)` en 返回英文描述（如 Every minute / Every N minutes / Every N hours / Every day at HH:mm），zh 保持现网文案。
  - `formatDateTime(null)` en 返回 `Not synced yet`，zh 保持 `尚未同步`。
  - `formatBytes`/`shortHash` 不变。
- `errors.ts`：
  - `ERROR_MESSAGES` 增加 en 映射（覆盖现有全部 code：`REPO_ALREADY_EXISTS`/`FILE_TOO_LARGE`/`NOT_PREVIEWABLE`/`REPO_ARCHIVED`/`PATH_NOT_FOUND`/`PATH_NOT_ALLOWED`/`CREDENTIAL_EXISTS`/`VALIDATION_FAILED`/`REPO_NOT_FOUND`/`FORBIDDEN`/`NOT_IMPLEMENTED`/`CREDENTIAL_NOT_FOUND`/`CREDENTIAL_INVALID`/`CLOUD_RATE_LIMITED`/`INTERNAL_ERROR`/`MIRROR_SYNCING`/`MIRROR_ERROR`/`TASK_RUNNING`/`TASK_ARCHIVED`/`TASK_NOT_FOUND`/`AGENT_NOT_FOUND`，以及 Phase 13 新增的 `RUN_NOT_FOUND`/`RUN_NOT_RUNNING` 如前端有映射则一并补齐），zh 保持现网文案。
  - `errorMessage(error, fallback)` 按当前语言返回：en fallback `Request failed`；`FILE_TOO_LARGE` en `Over {limitMb}MB, download only`；`CLOUD_RATE_LIMITED` en `Upstream rate limited, try again later`（带重试秒数时 `... (retry in about Ns)`）。
  - `toApiClientError` 的非 JSON 兜底 message 按当前语言：en `Request failed ({status})`，zh `请求失败（{status}）`。
- Webhook 投递历史（`ReposManage.tsx`）：
  - outcome 标签 en：`accepted` Accepted / `ignored` Ignored / `unmatched` Unmatched repo / `invalid_signature` Invalid signature / `invalid_payload` Invalid payload / `secret_unconfigured` Secret not configured；zh 保持现网 6 个中文标签不变。
  - summary：zh 保持显示后端 `item.summary`（既有测试断言 `cloud_push`/`未匹配已注册仓库`/`签名或令牌校验失败` 不变）；en 按 outcome 显示英文摘要（`secret_unconfigured` → `Webhook secret not configured`，`invalid_signature` → `Signature or token verification failed`，`invalid_payload` → `Request body is not valid JSON`，`ignored` → `Unmapped or ping event`，`unmatched` → `No registered repository matched`，`accepted` 保留 `item.summary` 或动作英文标签）。
  - 投递历史标题/按钮/空态/错误文案 en：`Delivery History` / `Refresh deliveries` / `Clear delivery history` / `No deliveries yet` 等。
- 运行详情页（`RunDetail.tsx`）：en 标题 `Run Details`，返回链接 `Back to Console`，状态标签使用 `RUN_STATUS_LABELS` 英文，触发方式使用 `TRIGGER_LABELS` 英文，耗时 en：`<60s` 显示 `${s}s`，否则 `${m}m ${s}s`（zh 保持 `${s} 秒` / `${m} 分 ${s} 秒`），日志区标题 `Logs`，截断提示、复制日志/刷新/取消运行/重试/加载/错误/空日志等文案均英文；`CANCELLED_BY_USER` 等错误 code 可保留原码或本地化说明（zh 现状不变）。
- 其他页面/组件：全部可见文案按同一规则双语；导航 en 标签示例：Overview / Repositories / Manage / Automation / Console / Agents / Manual / Settings。
- `zh` 模式下所有页面渲染结果与改造前保持一致（文字逐字相同），既有测试文件不得修改且全部通过。

### 3.4 站内用户手册英文版

- `Manual.tsx` 使用 `useI18n()`：`language === 'zh'` 时渲染现有中文 JSX/内容（**逐字保持现状**，保证 `manual.test.tsx` 全部既有断言原样通过）；`language === 'en'` 时渲染英文手册（新建 `ManualEn.tsx` 或同文件内组件）。
- 英文手册结构：
  - 根：`<section className={styles.page} data-testid="manual-page" aria-label="User Manual">`（不得使用 `<main>`）。
  - 单个 `<h1>User Manual</h1>`。
  - 9 个 `<h2>`，顺序与锚点（与中文一致）：
    1. `manual-intro`（`manual-intro-title`）→ `Product Overview`
    2. `manual-requirements`（`manual-requirements-title`）→ `Requirements`
    3. `manual-install`（`manual-install-title`）→ `Installation & Build`
    4. `manual-cli`（`manual-cli-title`）→ `CLI Commands`
    5. `manual-storage`（`manual-storage-title`）→ `Data Storage`
    6. `manual-features`（`manual-features-title`）→ `Features`
    7. `manual-security`（`manual-security-title`）→ `Security`
    8. `manual-testing`（`manual-testing-title`）→ `Testing`
    9. `manual-quickstart`（`manual-quickstart-title`）→ `Quick Start`
  - 英文内容需完整覆盖现手册全部主题与代码标识：环境（Node.js ≥ 20、npm）、安装/构建、7 个 CLI 命令（`repo-watch start/stop/status/register/list/archive/rebuild`）与 `--no-open`、`REPO_WATCH_HOME`、8 个数据文件/目录（`events.jsonl`、`events.db`、`fp-cache.db`、`config.json`、`tokens.json`、`repo-watch.pid`、`mirrors/`、`task-logs/`）、功能（监控引擎、概览、仓库目录筛选排序、仓库管理、仓库详情/镜像、自动化总控制台/运行详情/取消运行/`CANCELLED_BY_USER`/200,000 字符/复制日志、Webhook 投递历史/`webhook_deliveries`/6 种结果、15 款白名单智能体/`422 AGENT_NOT_FOUND`/只探测不执行、命令面板、活动趋势、通知中心、设置/语言切换）、安全（系统钥匙串 + `tokens.json` 回退、`127.0.0.1`、Origin、路径穿越、MIME 白名单、官方域、`shell: false`、`--flag=<prompt>`、`HMAC-SHA256`）、测试（`bash scripts/test.sh`、`npm run ci`、`cd e2e && npx playwright test`）、快速上手（绝对路径/注册本地仓库/扫描父目录、GitHub PAT `repo` 与 GitLab PAT `read_api`、密码框、保存凭据、列出云端仓库、添加选中仓库、`http://127.0.0.1:6500`）。
  - 英文手册正文不得包含中文字符（`/[\u4e00-\u9fff]/` 不匹配）。
- 英文模式切换：在 `/settings` 选择 `English` 后 `/manual` 显示英文手册；切回 `简体中文` 显示中文手册。

### 3.5 README 英文版与中文 README 同步

- 新建 `README.en.md`：`README.md` 的完整英文翻译，保留 9 个章节结构、全部 CLI 命令、8 项数据存储、Web 功能总览（含 Phase 12/13/14 内容）、HTTP API/SSE/Webhook、安全、固定测试脚本、测试与开发；顶部语言互链：`English | [简体中文](README.md)`。
- `README.md`：顶部添加语言互链 `[English](README.en.md) | 简体中文`；在 Web 功能/设置中心处补充语言切换（简体中文 / English，`/settings` 切换并持久化）与英文用户手册、`README.en.md` 说明；**必须保留** `backend/test/readme.test.ts` 全部必含字符串（`start/stop/status/register/list/archive/rebuild/--no-open`、`6500`、`REPO_WATCH_HOME`、`events.jsonl/events.db/fp-cache.db/config.json/repo-watch.pid`、`700`、`600`、`30s`、`5min`、`127.0.0.1`、`bash scripts/test.sh`、`scripts/test.sh.sha256`、`不得修改`、`npm run ci`、`Node.js **≥ 20**`）。
- `README.en.md` 正文英文（除语言链接 `简体中文` 外不含中文字符）。

### 3.6 Release 英文版（opencode 验收时执行）

- 验收阶段 opencode 使用 `gh release edit v1.0.0 --notes-file ...` 将 Release 说明更新为中英双语：保留现有中文内容并追加/并列完整 English release notes（覆盖 v1.0.0 核心功能、Phase 12、Phase 13、Phase 14 双语能力），不升版本、不打新 tag。

---

## 4. 测试计划

### 单轨 B（codebuddy）
- `frontend/test/i18n.test.tsx`（新建，测试内 `beforeEach` 清理 `repo-watch-language` 与 `repo-watch-settings`）：
  1. `parseLanguage(null/invalid/'zh'/'en')`、`LANGUAGE_STORAGE_KEY === 'repo-watch-language'`、`DEFAULT_LANGUAGE === 'zh'`。
  2. `messages` zh/en 键集合完全一致且所有值非空；`t` 占位符替换与缺失回退可用。
  3. Settings 页（带 SettingsProvider/ThemeProvider/NotificationProvider/LanguageProvider + MemoryRouter）：默认 zh 渲染 h1 设置；`getByLabelText('语言')` 选择 `en` → h1 `Settings`、4 个 section 标题英文、`document.documentElement.lang === 'en'`、`localStorage['repo-watch-language'] === 'en'` 且 `localStorage['repo-watch-settings']` 不包含 language 字段；unmount/remount 后仍为英文；切回 zh → 中文恢复且 `html lang='zh-CN'`。
  4. 英文模式下渲染代表性组件/页面（使用 `createFakeTransport` + MemoryRouter 等既有测试方式，localStorage 预置 `repo-watch-language='en'`）并断言关键英文文案：
     - `Sidebar`：Overview / Repositories / Manage / Console / Agents / Manual / Settings（及 `aria-label` 英文）；
     - `SettingsPanel`：`Open settings` / `Personalization` / `Theme` / `Language` 不要求 / `Sidebar collapsed` 等（按实现文案断言关键项）；
     - `CommandPalette`：placeholder/空态英文；`NotificationBell`：面板标题/空态/按钮英文；`StarPrompt`：英文文案；
     - `Dashboard`（heading、统计卡标签、活动趋势标题）、`RepoCatalog`（heading、筛选标签）、`ReposManage`（heading、Webhook 投递历史标题/按钮/结果标签与英文 summary）、`Tasks`（heading、按钮）、`Agents`（heading）、`RunDetail`（heading、返回链接、状态/触发/耗时/取消运行文案）。
  5. `describeCron` / `formatDateTime(null)` / `errorMessage(new ApiClientError(...))` 在 zh 与 en 下分别返回对应语言文案。
  6. 英文模式下上述页面关键区域不出现中文（可对特定容器 textContent 做 `/[\u4e00-\u9fff]/` 检查，测试数据使用 ASCII 夹具；允许品牌/数据值按实际夹具处理）。
- `frontend/test/manualEn.test.tsx`（新建）：
  - 预置 `repo-watch-language='en'`，`render(<LanguageProvider><Manual /></LanguageProvider>)`：
    - 根为 `section[data-testid="manual-page"]`、`queryByRole('main')` 不存在、单 h1 `User Manual`；
    - 9 个 h2 精确等于英文标题数组（顺序一致）；
    - 9 个锚点 id 与 `-title` id 存在；
    - `manual-storage` 含 8 个 code 标识、`manual-cli` 含 7 个 CLI 命令与 `--no-open`/`REPO_WATCH_HOME`、`manual-features` 含 `POST /api/webhooks/github`、`POST /api/webhooks/gitlab`、15 个 agent id、`/automation/console/runs/:taskId/:runId`、`CANCELLED_BY_USER`、`webhook_deliveries`、`Language`、`GET /api/search?q=&limit=5`、`GET /api/stats/overview?days=30`；`manual-security` 含 `HMAC-SHA256`、`shell: false`、`--flag=<prompt>`；`manual-testing` 含 `bash scripts/test.sh`、`npm run ci`、`cd e2e && npx playwright test`；`manual-quickstart` 含 `http://127.0.0.1:6500`；
    - 整个手册 textContent 不含 `/[\u4e00-\u9fff]/`。
  - 默认 zh（无 Provider）仍为中文 9 章（由既有 `manual.test.tsx` 覆盖，不修改）。
- 既有测试全部原样通过（不修改任何既有测试文件）；新增 2 个测试文件。
- 自测（PATH=/Users/oscar/.nvm/versions/node/v26.15.1/bin:$PATH）：`cd frontend && npm run typecheck && npm run lint && npm run build && npm test`；并检查 `README.md`/`README.en.md` 互链与 `shasum -a 256 -c scripts/test.sh.sha256`。

### 全量验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` → `bash scripts/test.sh` RESULT: PASS（shared 13、backend 229、frontend 既有 28 文件 + 新增 2 文件全部通过）。
2. `cd e2e && npx playwright test` → 6 passed（默认 zh，e2e 不改）。
3. 重启 daemon → 真实 API 冒烟（`GET /api/webhook/deliveries` 等既有端点正常；后端无改动）。
4. 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`）：
   - `/settings` 选择 English → h1 `Settings`、`html lang="en"`、`localStorage['repo-watch-language'] === 'en'`、侧边栏导航英文；刷新后仍英文；
   - 依次访问 `/`、`/repos`、`/repos/<id>`、`/manage`、`/automation/console`、`/automation/agents`、`/manual`、`/automation/console/runs/<不存在 uuid>/<不存在 uuid>`：断言关键标题/按钮/空态/错误为英文，主区域无明显残留中文（可检查主要标题/按钮文本）；`/manual` 为 9 个英文 h2 且无中文；
   - 切回 `简体中文` → 各页恢复中文（`/manual` 9 个中文 h2、设置 h1 `设置`、`html lang="zh-CN"`）；恢复浏览器到 zh 与 `/`。
   - 无控制台错误。
5. 检查 `README.md` 顶部语言互链与 `README.en.md` 完整存在；`readme.test.ts` 通过。
6. 更新 GitHub Release `v1.0.0` 为中英双语（`gh release edit v1.0.0 --notes-file ...`），并在 `docs/acceptance-phase-14.md` 记录结果；commit + `git push origin main`；发送 `[DONE]`。

---

## 5. 退出标准

1. §3.1–§3.5 全部契约实现；zh 默认界面文案与现网逐字一致，既有测试与 e2e 全部原样通过。
2. 轨道 B：frontend typecheck/lint/build/test 全过；新增 `i18n.test.tsx`、`manualEn.test.tsx` 全过；未修改任何既有测试文件。
3. `bash scripts/test.sh` RESULT: PASS；`e2e` 6 passed；浏览器中英切换走查通过（无控制台错误、无残留中文主要文案）。
4. `README.en.md` 完整、`README.md` 互链并保留 `readme.test.ts` 必含字符串；`Manual.tsx` zh 保持现状、en 9 章/锚点/单 h1/无 main。
5. GitHub Release `v1.0.0` 已更新为中英双语；`docs/acceptance-phase-14.md` 已落盘；commit + push 完成。
6. 边界：`backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json`、版本号 `1.0.0` 未改；零新依赖；语言仅存 `repo-watch-language`，不污染 `repo-watch-settings`。

## 6. 非本阶段范围

- 不做后端 API/错误码多语言化（后端保持语言中立，前端按 code 本地化）；不做第三种语言；不做浏览器语言自动检测（默认 zh，手动在设置中切换）；不升版本、不打新 tag；不修改既有测试与 e2e。

## 7. 协调点

- spec 连续 3 次 PASS 后，opencode 派发单轨 B（codebuddy，`frontend/**` + `README.md` + `README.en.md`）；契约交汇点为 `frontend/src/i18n/LanguageContext.tsx` 导出接口、`LANGUAGE_STORAGE_KEY='repo-watch-language'`、手册英文标题/锚点与 `README.en.md`。
- codebuddy 完成后向 codex 提交 `[DEV-DONE]` 并抄送 opencode，连续 3 次 PASS（FAIL 清零重计）后由 opencode 执行全量阶段验收（含 Release 双语更新）、提交、推送与 `[DONE]`。
