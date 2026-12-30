# Repo Watch — Phase 11 Spec v3：用户手册 / README 全量更新 + v1.0.0 发布

> 状态：v3（修正 v2 审核阻塞项：§1/§5 与 §3.3 的依赖版本措辞矛盾；澄清 package-lock diff 字段数），待 codex 审核（连续 3 次 PASS 后方可 dispatch codebuddy 开发）
> 依据：用户 2026-12-30 需求「更新网站内的用户手册，和 github 仓库内的 readme，并发布 release」+ 当前代码（截至 Phase 10e，commit 667b7b7）
> 产出方：codebuddy（轨道 B：`frontend/src/pages/Manual.tsx`、`frontend/test/manual.test.tsx`、`README.md`、版本号文件）
> 审核者：codex

---

## 1. 背景与目标

Phase 6.1 定稿的站内用户手册（`Manual.tsx`，9 个 h2 固定章节）与仓库根 `README.md` 只覆盖了 MVP 阶段的本地监控 + 基础云端能力，此后 Phase 6/7/8W/9/9.1/10a–10e 交付的功能尚未写入文档：

- `README.md` 仍是 80 行旧版：缺少 Web 界面页面说明、主题/侧边栏/Star 提示、云端仓库镜像与文件预览/历史/同步、Webhook 接收端点与密钥、自动化任务系统（cron 调度、模板、归档、运行日志、自动 commit）、智能体面板与 15 款白名单 CLI 智能体、仓库目录筛选/排序、钥匙串细节、新增数据目录（`tokens.json`/`mirrors/`/`task-logs/`）、E2E 测试等。
- `Manual.tsx` 的「功能说明」「安全说明」「数据存储」「快速上手」等内容同样滞后（例如数据存储只列 5 个文件、无自动化/智能体/Webhook/仓库目录/镜像/主题说明、页头仍声称「内容以 README 与现有界面为准」但未同步）。
- 项目尚无任何 git tag / GitHub Release，package 版本仍为 `0.1.0`。

本阶段目标：
1. **重写 `README.md`**：完整、准确反映当前版本（v1.0.0）的全部功能、页面、CLI、数据存储、安全、Webhook、自动化/智能体、测试与开发命令；继续保持简洁可读的 README 定位（可链接 `docs/` 验收文档）。
2. **更新站内用户手册 `Manual.tsx`**：保持 **9 个 h2 章节标题逐字不变**（`e2e/tests/app.spec.ts` 用例 4 硬校验，不可改 e2e），刷新并扩充各章节内容以覆盖当前功能；保留既有锚点 id 与既有测试断言所需文本，并更新 `frontend/test/manual.test.tsx` 补充新内容断言。
3. **版本号统一为 `1.0.0`**：root / shared / backend / frontend 的 `package.json` 及 `package-lock.json` 中对应 0.1.0 版本字段统一更新为 `1.0.0`；仅允许 §3.3 指定的 6 处版本字段变化（含 backend `@repo-watch/shared` workspace pinned 依赖 `0.1.0 → 1.0.0`），不修改任何第三方依赖版本，不新增/删除依赖。
4. 由 opencode 在验收通过后执行：commit + push `main` + 打 tag `v1.0.0` + `gh release create v1.0.0` 发布（release notes 覆盖 v1.0.0 主要内容与验证结果）。

本阶段**不含业务功能/接口/类型变更**。

## 2. 交付物（codebuddy，单轨）

```
README.md                         # 全量重写（当前功能完整说明）
frontend/src/pages/Manual.tsx     # 9 个 h2 不变；内容刷新扩充（含功能/存储/安全/快速上手/自动化等）
frontend/test/manual.test.tsx     # 保留既有断言；新增对更新内容的断言
package.json                      # version 0.1.0 → 1.0.0（仅版本字段）
shared/package.json               # 同上
backend/package.json              # 同上 + "@repo-watch/shared" pinned 依赖 "0.1.0" → "1.0.0"
frontend/package.json             # 同上
package-lock.json                 # 仅 6 处：root/""/backend/frontend/shared 的 version + backend 的 @repo-watch/shared 依赖 → 1.0.0（yocto-queue 0.1.0 等其余不变）
```
- 不得改动 `backend/src/**`、`shared/src/**`、`frontend/src/**` 除 `Manual.tsx` 外的文件、`scripts/test.sh`、`e2e/**`、`docs/specs/**`。

## 3. 内容契约（必须准确，事实来源为当前代码）

### 3.1 README.md 结构要求（建议章节，可微调但须覆盖全部要点）
1. **项目名 + 一句话定位**：本地 + 云端（GitHub / GitLab）仓库监控，事件 JSONL + SQLite，本机常驻服务 + Web 界面 `http://127.0.0.1:6500`。
2. **功能总览 / Web 界面**（按侧边栏真实结构）：
   - 概览 `/`：事件统计卡片（总数/今日/文件/git/云端/仓库数）、仓库列表、最近活动；SSE 实时事件流。
   - 仓库目录 `/repos`：查看全部仓库（含已归档）；**默认活跃仓库置顶、已归档置底**；筛选（状态：全部/活跃/已归档；运行状态：全部/运行中/已停止/异常；类型：全部/本地/GitHub/GitLab；AND 组合，只显示匹配项）；排序（默认（活跃优先）/首字母 A→Z/Z→A/时间早→晚/晚→早，按加入时间）；计数、重置筛选、无匹配空态；点击名称进入详情。
   - 仓库管理 `/manage`：注册本地仓库（绝对路径，realpath 规范化）、扫描父目录批量注册；云端凭据（GitHub/GitLab PAT，密码框，保存到系统钥匙串，不可用回退 `tokens.json`，凭据列表/删除）、列出云端仓库并添加；Webhook 配置（GitHub/GitLab URL、生成/轮换密钥一次性明文、隧道提示）；已注册仓库（活跃/已归档）。
   - 仓库详情 `/repos/:id`：事件流（实时连接状态 + `Last-Event-ID` 断线补发）、文件浏览器、语法高亮预览、下载、git 历史版本；云端仓库镜像状态（同步中/就绪/失败）、同步时间、立即同步。
   - 自动化（可折叠分组）：
     - 总控制台 `/automation/console`（`/tasks` 重定向至此）：新建/编辑任务（名称、模板（内置「每日 AI 资讯」，`{{date}}` 当日日期占位符）、智能体、仓库、Prompt、cron 表达式（5 段，带下次运行预览）、启用/停用）；任务三态 已激活/未激活/已归档（归档/取消归档，运行中归档 409，归档任务运行 410）；立即运行、运行记录、日志尾部；调度器重叠跳过、超时、停机恢复等。
     - 智能体面板 `/automation/agents`：PATH 探测 15 款白名单 CLI 智能体（只探测不执行，不缓存，显示 binary/解析路径/已安装状态），「刷新检测」，动态摘要 `已检测到 X / N`；新建/编辑任务仅可选已安装智能体，未安装返回 `422 AGENT_NOT_FOUND`。
     - **15 款白名单智能体**（固定顺序）：`pi`、`codebuddy`（CodeBuddy）、`codex`（Codex）、`claude`（Claude）、`opencode`（OpenCode）、`gemini`（Gemini）、`cursor-agent`（Cursor Agent）、`goose`（Goose）、`grok`（Grok）、`qoder`（Qoder）、`aider`（Aider）、`trae`（Trae，可执行文件 `traecli`）、`zcode`（ZCode）、`copilot`（GitHub Copilot）、`kimi`（Kimi Code）。**Qwen Code 已由 Qoder 替换**（不再支持 `qwen`）。
     - 任务运行成功后自动 `git add -A && git commit`（message `chore(task): <名称> — <YYYY-MM-DD HH:mm>`），记录 `commitHash` 并写入 `category=task` 事件。
   - 用户手册 `/manual`：站内 9 章使用说明（与 README 同步）。
   - 界面通用：深色/浅色主题（设置里切换，持久化）、侧边栏可折叠、右下角 GitHub Star 提示（可关闭，3 天后重现）。
3. **环境要求**：Node.js ≥ 20、npm。
4. **安装与构建**：`npm install`、`npm run build`（以及 `npm start`/`repo-watch` 启动说明如适用，按真实脚本）。
5. **CLI 命令**：与现有 README 相同 8 行（start/start --no-open/stop/status/register/list/archive/rebuild）+ `REPO_WATCH_HOME`；保持现有文字准确。
6. **数据存储**：`~/.repository-control/`（700）所有条目：
   - `events.jsonl`（权威源，追加，fsync）
   - `events.db`、`fp-cache.db`、`config.json`（600）、`tokens.json`（600，钥匙串回退/迁移前 token）、`repo-watch.pid`、`mirrors/`（云端仓库镜像）、`task-logs/`（自动化运行日志）
7. **HTTP API / SSE / Webhook**：
   - REST `/api/*` + SSE `/api/events/stream`（`Last-Event-ID`）。
   - Webhook：`POST /api/webhooks/github`、`POST /api/webhooks/gitlab`；HMAC-SHA256 签名校验；支持 push / PR / Issue 等云端事件；ping 不入库；未匹配仓库返回 200 不入库；webhook 路径豁免 Origin 校验（其余修改类 POST/PATCH/DELETE 仍强制同源 `Origin`），公网隧道只暴露这两个 webhook 路径；密钥在「仓库管理 → Webhook」生成/轮换，仅生成时一次性显示明文。
8. **安全**：保留现有 5 条并补充——智能体执行仅限白名单 15 款；`child_process.spawn` 始终 `shell: false`；prompt 作为单个 argv 元素或单个 `--flag=<prompt>` 元素传递（位置参数组前置 `--` 终止符），不拼接 shell、不拆分 prompt；智能体检测只做 PATH 文件可执行探测，不执行 CLI；`/api/tasks/agents` 不泄露多余信息。
9. **测试与开发**：
   - `bash scripts/test.sh` 唯一验收入口 + SHA-256 锁定说明（保留现有段落）。
   - `npm run ci` 聚合 lint/typecheck/test/build。
   - E2E：`cd e2e && npx playwright test`（6 条：加载/本地注册/主题/手册 9 章/SSE 事件流/代码高亮）。
   - 文档链接：`docs/specs/` 与 `docs/acceptance-phase-*.md`。
10. **License/仓库**（若无法确认许可证则不要杜撰，可省略）。

### 3.2 Manual.tsx 内容要求
- **硬约束**：
  - 9 个 h2 章节标题逐字且顺序不变：`产品简介`、`环境要求`、`安装与构建`、`CLI 命令`、`数据存储`、`功能说明`、`安全说明`、`测试说明`、`快速上手`（`e2e` 用例与 `manual.test.tsx` 校验）。
  - 页面根仍为 `<section data-testid="manual-page" aria-label="用户手册">`，单 h1 `用户手册`，无 `<main>`。
  - 保持既有 `id`：`manual-intro`、`manual-requirements`、`manual-install`、`manual-cli`、`manual-storage`、`manual-features`、`manual-security`、`manual-testing`、`manual-quickstart`。
  - 既有 `manual.test.tsx` 所有断言继续通过（7 个 CLI 命令文本、`--no-open`、`REPO_WATCH_HOME`、存储 5 文件至少包含、`bash scripts/test.sh`、`npm run ci`、`http://127.0.0.1:6500`、`仓库管理`、本地路径/PAT 步骤关键词、`系统钥匙串（macOS）`/`tokens.json`/`兼容读取旧`/不出现 `600 文件`）。
- **内容更新（在既有章节内扩充，不新增 h2）**：
  - `产品简介`：补充当前能力（Web 界面、云端镜像、Webhook、自动化任务与智能体面板、仓库目录筛选排序、主题等）。
  - `环境要求` / `安装与构建`：保持准确（可补 `repo-watch start`/`npm run build` 说明）。
  - `CLI 命令`：保持 7 子命令 + `--no-open` 说明与 `REPO_WATCH_HOME`。
  - `数据存储`：文件表扩充为 8 项：`events.jsonl`、`events.db`、`fp-cache.db`、`config.json`、`tokens.json`、`repo-watch.pid`、`mirrors/`、`task-logs/`（说明各用途与 700/600 权限）。
  - `功能说明`：在保留原有 4 条基础上，补充：
    - Web 界面各页面（概览/仓库目录/仓库管理/仓库详情/自动化总控制台/智能体面板/用户手册）一句话说明；仓库目录默认活跃优先 + 筛选/排序；主题与侧边栏折叠；云端镜像与文件预览/历史/同步。
    - 自动化任务：cron 调度（5 段 + 预览）、内置「每日 AI 资讯」模板（`{{date}}`）、三态 已激活/未激活/已归档、运行记录与日志、成功后自动 commit（message 规则）、未安装智能体 422、运行中归档 409 / 归档任务运行 410（可按用户可读表述）。
    - 智能体面板：15 款白名单列表（含 qoder 替换 qwen、trae→traecli、zcode、copilot、kimi；15 款固定顺序列表）、只做 PATH 探测不执行、仅已安装可选。
    - Webhook：GitHub/GitLab 端点、HMAC-SHA256、ping 不入库、密钥一次性显示/轮换、隧道只暴露 webhook 路径。
    - 右下角 GitHub Star 提示（可关闭、3 天重现）。
  - `安全说明`：保留现有 5 条（钥匙串/tokens.json 表述必须保留），补充白名单 15 款智能体 + `shell:false` + prompt 单 argv / `--flag=<prompt>` / `--` 终止符 + 探测不执行 CLI + Webhook 签名校验与 Origin 豁免仅限 webhook。
  - `测试说明`：保留 `bash scripts/test.sh` + `npm run ci`，补 E2E `cd e2e && npx playwright test`（6 条）。
  - `快速上手`：保留既有本地路径怎么填 / PAT 怎么填（全部关键词保留），可补充：3) 仓库目录筛选排序；4) 自动化创建任务并手动运行；5) Webhook 配置步骤；6) 主题切换。
  - 文末 `来源：README §x` 的指向按新 README 章节号调整一致。
- `manual.test.tsx` 更新（允许并建议）：保留全部既有断言；将存储文件断言扩展为 8 项（或新增单独用例）；新增断言覆盖：15 款智能体列表/智能体面板/自动化总控制台/仓库目录筛选排序说明/Webhook 端点/主题与 Star 提示/`task-logs/`、`mirrors/`、`tokens.json`。
- 不新增 CSS 依赖/不破坏布局；沿用 `styles` 现有类与语义标签。

### 3.3 版本号（1.0.0）
- `package.json`（root）、`shared/package.json`、`backend/package.json`、`frontend/package.json` 的 `version` 由 `0.1.0` → `1.0.0`。
- **`@repo-watch/shared` pinned 依赖同步**：`backend/package.json` 的 `"@repo-watch/shared": "0.1.0"` → `"1.0.0"`；`package-lock.json` 中 `packages["backend"].dependencies["@repo-watch/shared"]` 由 `"0.1.0"` → `"1.0.0"`（与 shared 包新版本一致；`frontend` 保持 `"*"` 不变；workspace link 解析不受影响）。
- `package-lock.json` 仅允许修改以下 **6 处字段**（即 `git diff package-lock.json` 恰为 6 个字段改动 / 12 个 +/- diff 行，无其他差异）：
  1. 顶层 `version`（原第 3 行）：`0.1.0` → `1.0.0`
  2. `packages[""].version`（原第 9 行）：`0.1.0` → `1.0.0`
  3. `packages["backend"].version`（原第 21 行）：`0.1.0` → `1.0.0`
  4. `packages["backend"].dependencies["@repo-watch/shared"]`（原第 24 行）：`"0.1.0"` → `"1.0.0"`
  5. `packages["frontend"].version`（原第 50 行）：`0.1.0` → `1.0.0`
  6. `packages["shared"].version`（原第 6758 行）：`0.1.0` → `1.0.0`
- **禁止修改** `node_modules/yocto-queue` 的 `version: "0.1.0"`（第三方依赖，保持原样）以及任何其他依赖版本/完整性字段；不新增/删除依赖。
- 验收：
  - 4 个 `package.json` 的 `version` 均为 `1.0.0`：`grep -n '"version": "0.1.0"' package.json shared/package.json backend/package.json frontend/package.json` 无输出；
  - `package-lock.json` 中仅剩 1 处 `"version": "0.1.0"` 且位于 `node_modules/yocto-queue` 内（`grep -n '"version": "0.1.0"' package-lock.json` 仅输出原第 6739 行）；root/`packages[""]`/`backend`/`frontend`/`shared` 的 version 均为 `1.0.0`，`packages["backend"].dependencies["@repo-watch/shared"]` 为 `1.0.0`；
  - `git diff package-lock.json` 仅包含上述 6 个字段改动（12 个 +/- diff 行）；
  - `npm run ci` / `scripts/test.sh` 全过。

### 3.4 Release（opencode 执行，不在 codebuddy 范围）
- 验收通过后提交并 push `main`；创建 annotated/lightweight tag `v1.0.0` 并 push tag；`gh release create v1.0.0`（title `Repo Watch v1.0.0`，notes 用中文概述核心功能：本地/云端监控、Web 界面与仓库目录筛选排序、Webhook、自动化任务与 15 款白名单智能体、安全与钥匙串、测试与验收；附测试结果与文档链接），确认 `gh release view v1.0.0` 成功并返回 URL。
- 落 `docs/acceptance-phase-11.md` 记录验收与 release URL/commit/tag。

## 4. 退出标准
1. `README.md` 覆盖 §3.1 全部要点，无过时/错误表述（如仍写 5 款智能体、旧存储文件列表、无自动化等）；无密钥/隐私信息。
2. `Manual.tsx` 满足 §3.2 全部硬约束与内容要点；`manual.test.tsx` 既有 + 新增断言全过；`e2e` 用例 4 仍 9 个 h2 且标题一致。
3. 版本号 §3.3 完成（4 个 `package.json` version=1.0.0；`backend/package.json` 与 `package-lock.json` 的 `@repo-watch/shared` pinned 依赖为 `1.0.0`；`package-lock.json` 仅 6 个字段 / 12 个 +/- diff 行变化、`node_modules/yocto-queue` 保持 `0.1.0`）；`npm run ci`、`git diff package-lock.json` 核对通过。
4. 边界：改动仅 `README.md`、`frontend/src/pages/Manual.tsx`、`frontend/test/manual.test.tsx`、根/三 workspace `package.json`、`package-lock.json`、`docs/**`；`scripts/test.sh` 与 `e2e/**` 未改；`backend/src`、`shared/src`、其他 `frontend/src` 未改。
5. opencode 验收：停 daemon → `shasum -a 256 -c scripts/test.sh.sha256` OK → `bash scripts/test.sh` RESULT: PASS → `cd e2e && npx playwright test` 6 passed → 重启 daemon → 浏览器走查 `/manual` 9 章内容与 `/` 正常、`README.md` 抽检 → 落 `docs/acceptance-phase-11.md` → commit + push → tag `v1.0.0` + `gh release create` 成功并核对 release URL 与资产源码 tag。

## 5. 非本阶段范围（禁止）
- 新增/修改任何业务功能、API、类型、调度/智能体逻辑
- 修改 `scripts/test.sh`、`e2e/**`
- 修改其他既有测试（除 `frontend/test/manual.test.tsx` 外）
- 在 README/手册中写入真实 token、内网地址或未实现功能
- 修改第三方依赖版本或新增/删除依赖；仅允许 §3.3 指定的 backend `@repo-watch/shared` workspace pinned 依赖 `0.1.0 → 1.0.0` 及 `package-lock.json` 6 个版本字段变化

## 6. 协调点
- 单轨 codebuddy：先完成 `README.md` + `Manual.tsx` + `manual.test.tsx` + 版本号，自测 `npm run typecheck && npm run lint && npm run build && npm test` 后发 `[DEV-DONE]` 给 codex（附改动文件 + 聚合 sha256 + 自测结果）。
- codex 审核 spec 连续 3 次 PASS 后 dispatch；code 审核连续 3 次 PASS 后 opencode 验收并发布 v1.0.0。
