# Repo Watch — Phase 11 阶段验收记录（用户手册 / README 全量更新 + v1.0.0 发布）

> 执行者：opencode（协调者）
> 时间：2026-12-30
> 审核：Phase 11 spec v3 连续 3 次 PASS（sha256 `d6acd341…560b`）；代码（codebuddy 单轨共 8 文件，聚合 sha256 `3725f6a4…21858`）连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon pid 71043） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（shared/backend/frontend lint/typecheck/test/build 全过） |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（含用例 4 用户手册 9 个 h2） |
| 4 | README.md 全量更新 | ✅ 106 行、9 章：定位 + 环境/安装构建/CLI 8 命令 + `REPO_WATCH_HOME` + 数据存储 8 项（events.jsonl / events.db / fp-cache.db / config.json(600) / tokens.json(600) / repo-watch.pid / mirrors/ / task-logs/）+ Web 界面与功能总览（概览 / 仓库目录默认活跃优先 + 三维筛选 + 5 排序 / 仓库管理 / 仓库详情与云端镜像 / 自动化总控制台 / 智能体面板 / 15 款白名单固定顺序 + qoder 替换 qwen + trae→traecli / 手册）+ HTTP API / SSE / Webhook（HMAC-SHA256、ping 不入库、webhook 豁免 Origin）+ 安全（钥匙串、Host/Origin、路径穿越、MIME 白名单、白名单 15 款 + `shell:false` + prompt 单 argv/`--flag=`/`--` 终止符 + 探测不执行）+ 固定测试脚本 + `npm run ci` / e2e |
| 5 | 站内用户手册 `Manual.tsx` | ✅ 9 个 h2 逐字且顺序不变（产品简介/环境要求/安装与构建/CLI 命令/数据存储/功能说明/安全说明/测试说明/快速上手）；根 section `manual-page`、单 h1、无 `<main>`、9 个既有锚点 id 不变；内容扩充含 8 项存储、15 款智能体（Qoder 替换 Qwen、Trae `traecli`、ZCode、GitHub Copilot、Kimi Code）、总控制台/智能体面板/仓库目录筛选排序/主题与 Star 提示/云端镜像/Webhook/安全边界/E2E |
| 6 | `manual.test.tsx` | ✅ 保留全部既有断言（7 CLI 文本、`--no-open`、`REPO_WATCH_HOME`、存储、`bash scripts/test.sh`、`npm run ci`、钥匙串/tokens.json/`兼容读取旧`/不出现 `600 文件` 等），新增 3 个用例覆盖新内容；前端 `npm test` 21 文件 151 用例全过 |
| 7 | 版本号统一 1.0.0 | ✅ root / shared / backend / frontend `package.json` version 均 `1.0.0`（无 0.1.0）；`backend/package.json` `@repo-watch/shared` = `1.0.0`，`frontend` 保持 `"*"`；`package-lock.json` 仅 6 个字段（12 +/- 行）变化：顶层 version、`packages[""].version`、`packages["backend"].version`、`packages["backend"].dependencies["@repo-watch/shared"]`、`packages["frontend"].version`、`packages["shared"].version`；唯一残留 `"version": "0.1.0"` 位于 `node_modules/yocto-queue` 第 6739 行（未改第三方依赖）；`git diff --numstat package-lock.json` = `6 6` |
| 8 | 改动边界 | ✅ 仅 `README.md`、`frontend/src/pages/Manual.tsx`、`frontend/test/manual.test.tsx`、4 个 `package.json`、`package-lock.json`、`docs/specs/repo-watch-phase-11.md`、`docs/acceptance-phase-11.md`；`scripts/test.sh`、`e2e/**`、`backend/src/**`、`shared/src/**`、其他 `frontend/src/**` 与既有测试未改 |
| 9 | 浏览器走查（Playwright Chromium，重启 daemon pid 60966 后） | ✅ `/manual`：h1 用户手册、9 个 h2 精确顺序、9 个锚点；正文包含 15 款/Qoder/Trae/traecli/ZCode/GitHub Copilot/Kimi Code/Qwen 已替换说明/task-logs/、mirrors/、tokens.json、events.db、`/api/webhooks/github`、`/api/webhooks/gitlab`、总控制台、智能体面板、仓库目录、Star、主题、shell、scripts/test.sh、npm run ci、playwright；无控制台/页面错误；`/` 概览统计卡片可见 |
| 10 | v1.0.0 Release | ✅ commit `5e016d1` + push main；annotated tag `v1.0.0`（tag 对象 `5aa9df4`）并 push；`gh release create v1.0.0` 成功；`gh release view v1.0.0` 核对：`Repo Watch v1.0.0` / Latest / tag `v1.0.0` / URL https://github.com/05ca2/RepoWatch/releases/tag/v1.0.0 |

## 结论

Phase 11 验收通过。站内用户手册与 GitHub README 已全量同步至当前全部功能（截至 Phase 10e），版本号统一为 `v1.0.0`，并发布 GitHub Release `Repo Watch v1.0.0`。
