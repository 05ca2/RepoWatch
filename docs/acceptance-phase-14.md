# Repo Watch — Phase 14 阶段验收记录（英文版：Web 双语 + 站内用户手册英文版 + README 英文版 + Release 英文说明）

> 执行者：opencode（协调者）
> 时间：2026-12-31
> 审核：Phase 14 spec v1 连续 3 次 PASS（`docs/specs/repo-watch-phase-14.md`，221 行，sha256 `f7aa194d0cc9d74cebfc351ba1a282a1a26ba8539bbc47a61c01f88a82875da3`）
> 代码：单轨 B（codebuddy，35 文件）原聚合 sha256 `35625582d6b7426f7240be7352139ce72f587de149435bef96c8f12a46d5c6f5` 连续 3 次 PASS；opencode 浏览器验收发现英文模式 3 处残留（/manage tunnel hint、Tasks 筛选全角括号、OverviewCharts 百分比全角括号），打回修复后新聚合 sha256 `318b6643df79c91ff7278e8e820a249fad33584ecd3359f451e2a1d1ba8bb729` 连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0：shared 13/13、backend 27 文件 229 用例、frontend 30 文件 208 用例（基线 28/194，+2 文件 +14 用例）、root 校验，lint/typecheck/build 全过 |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（默认 zh，e2e 未修改） |
| 4 | i18n 基础设施（spec §3.1） | ✅ 新增 `frontend/src/i18n/LanguageContext.tsx`、`messages.ts`、`translate.ts`：`Language='zh'\|'en'`、`DEFAULT_LANGUAGE='zh'`、`LANGUAGE_STORAGE_KEY='repo-watch-language'`、`parseLanguage`、`LanguageProvider`（独立 key 持久化、同步 `document.documentElement.lang`、同步 `getActiveLanguage/setActiveLanguage`）、`useI18n()`/`t()`（占位符与回退）；默认 context zh + zh 字典（无 Provider 单测保持中文）；zh/en 各 480 键且键集合一致、值非空；`App.tsx` 包裹 `LanguageProvider` |
| 5 | 设置页语言切换（spec §3.2） | ✅ `/settings`「外观与布局」新增语言选择器（zh 标签 `语言` / en `Language`，id `page-settings-language`，选项 `简体中文`/`English`）；语言写入 `repo-watch-language`，不写入 `repo-watch-settings`；整页与 `SettingsPanel` 文案双语；zh 文案与现网逐字一致 |
| 6 | 全站双语（spec §3.3） | ✅ 28 个既有文件修改 + 7 个新增（i18n 3 + ManualEn + 2 测试 + README.en.md）：页面 Dashboard/RepoCatalog/RepoDetail/ReposManage/Tasks/Agents/RunDetail/Settings/Manual、组件 Sidebar/Layout/CommandPalette/NotificationBell/StarPrompt/OverviewCharts/EventItem/EventList/FilePreview/FileTree/StatusBadge/SyncStatus/StatCard/SettingsPanel、工具 format/errors/viewModel、通知/Toast/hooks 等全部接入 i18n；Webhook 投递结果 6 种中文/英文标签与英文 summary；RunDetail 耗时 en `${s}s` / `${m}m ${s}s`；zh 逐字不变 |
| 7 | 站内用户手册英文版（spec §3.4） | ✅ `Manual.tsx` 按语言分流：zh 保留原中文 JSX 逐字不变；en 渲染 `ManualEn.tsx`：`section[data-testid="manual-page"]`（非 main）、单 h1 `User Manual`、9 个英文 h2（Product Overview / Requirements / Installation & Build / CLI Commands / Data Storage / Features / Security / Testing / Quick Start）、同锚点与 `-title` id、内容覆盖 CLI/存储/功能/安全/测试/快速上手、正文无 CJK |
| 8 | README 英文版（spec §3.5） | ✅ 新建 `README.en.md`（9 章完整英文翻译，顶部 `English \| [简体中文](README.md)`，除语言链接 `简体中文` 外无 CJK）；`README.md` 顶部 `[English](README.en.md) \| 简体中文` 并补充 Phase 14 语言切换/英文手册说明；`backend/test/readme.test.ts` 3/3 通过（必含字符串保留） |
| 9 | 新增测试与既有测试兼容 | ✅ 新增 `frontend/test/i18n.test.tsx`（9 用例：parseLanguage、字典键对齐、Settings 语言切换/持久化/html lang、英文模式代表性组件/页面、format/errors 双语、3 处英文残留回归）与 `frontend/test/manualEn.test.tsx`（5 用例：9 英文 h2、锚点、内容标识、无 CJK）；既有测试文件全部未修改且原样通过（`settings.test.tsx`/`settingsPage.test.tsx`/`manual.test.tsx`/`tasks.test.tsx`/`webhook.test.tsx`/`reposManage.test.tsx`/`routing.test.tsx` 等） |
| 10 | 改动边界 | ✅ 仅 `frontend/**`、`README.md`、`README.en.md`、`docs/specs/repo-watch-phase-14.md`、`docs/acceptance-phase-14.md`；`backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 未改；零新依赖；版本保持 `1.0.0`；无 DB/API 变更 |
| 11 | 真实 API 冒烟（重启 daemon pid 99190 后） | ✅ `GET /api/webhook/deliveries` → 200；`GET /api/stats/overview?days=7` → 200；后端无改动 |
| 12 | 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`） | ✅ `/settings` 切到 English：h1 `Settings`、4 个 section 标题英文、侧边栏 Overview/Repositories/Manage/Console/Agents/Manual/Settings、`html lang="en"`、`localStorage['repo-watch-language']==='en'` 且 `repo-watch-settings` 未含 language 字段；访问 `/`（Repository Overview / Event Statistics / Activity Trends / Event Categories `13 (81%)`）、`/repos`（Repository Catalog）、`/repos/695f1615-…`（Event Stream / File Browser）、`/manage`（Manage Repositories，tunnel hint 英文）、`/automation/console`（Automation Console，筛选 `All (0)` 等）、`/automation/agents`（Agents Panel）、`/manual`（User Manual，9 个英文 h2）、`/automation/console/runs/<uuid>/<uuid>`（Run Details + Retry）均英文且页面 CJK 计数均为 0；切回 `简体中文`：`/settings` h1 `设置`、侧边栏中文、`html lang="zh-CN"`、`localStorage['repo-watch-language']==='zh'`，`/manual` 9 个中文 h2 恢复；首页 console 消息 0；走查后浏览器恢复为 zh 并停留在 `/` |
| 13 | Release 双语更新（spec §3.6） | ✅ `gh release edit v1.0.0` 已将 Release 说明更新为中英双语：保留中文 v1.0.0 + Phase 12/13 增量说明，追加完整 English release notes（Core Features / Verification & Docs / Incremental Updates 含 Phase 12/13/14 双语能力）；未升版本/未打新 tag |
| 14 | 提交与运行态 | ✅ commit + `git push origin main`；daemon 重启于 6500（pid 99190，`--no-open`）；版本保持 v1.0.0 |

## 说明
- 首次验收（原聚合 `35625582…` 已 3/3 PASS）在真实浏览器英文模式发现 3 处残留：`/manage` 的 Webhook tunnel hint 仍显示后端中文、Tasks 筛选计数 `All（0）` 与 OverviewCharts 分类百分比 `13（81%）` 使用全角括号。已打回 codebuddy 修复（新增 3 组 zh/en 对齐键与回归用例，zh 保持原样），修复后新聚合 `318b6643…` 重新通过 codex 连续 3 次 PASS。
- 英文模式不翻译后端返回的原始数据/错误 code；用户可见错误文案经 `errors.ts` 按 code 本地化，Webhook 投递摘要在 en 下按 outcome 本地化。

## 结论

Phase 14 验收通过。本地网站全站双语（`/settings` 语言切换 + 持久化）、站内用户手册英文版、README 英文版与 GitHub Release 双语说明均已落地，并通过全量测试、E2E、真实 API 与浏览器中英切换走查。
