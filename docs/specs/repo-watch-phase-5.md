# Repo Watch — Phase 5 Spec v2：收尾交付（自动开浏览器 + README + 整体联调）

> 状态：v2（已吸收 codex 第 1 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch）
> 依据：Phase 0 v5.1 + Phase 1/1F/2/3/4（均已过审）
> 产出方：pi（后端收尾）+ codebuddy（前端收尾）——并行；整体联调由 opencode 执行
> 审核者：codex
> v2 变更：`--no-open` 定为必做；daemon 注入点写死；退出标准改为可测（监听成功/opener 抛错不异常/SIGTERM 0）；§3.3 归属 opencode + 落 docs/acceptance-phase-5.md；轨道 B 文案清理补可测退出标准。
> v2.1 变更：openBrowser 三态（省略=默认 / null=禁用 / fn=注入）消除 undefined 语义冲突；runDaemon 增 signal/onReady 可停止缝；测试方案写死（单元层抽函数 + 常驻层临时 REPO_WATCH_HOME 冒烟，不真开浏览器）；测试文件路径改 backend/test/。

---

## 1. 本阶段范围

MVP 收尾：**启动自动开浏览器**、**README 文档**、**整体联调与总体验收（Phase 0 §9 七条，由 opencode 执行）**、清理 Phase 2/3/4 遗留的非阻塞项。不做新功能。

## 2. 交付物

### 轨道 A（pi，backend/）
```
backend/src/cli.ts         # 解析 --no-open；把 openBrowser(null|默认) 传入 runDaemon
backend/src/daemon.ts      # runDaemon(root, { openBrowser?, signal?, onReady? })：listen 成功后调用 opener / onReady
backend/test/daemon.test.ts# opener 注入测试（测试文件放 backend/test/，与仓库约定一致；或并入 cli.test.ts）
README.md（仓库根）        # 见 §3.2
```

### 轨道 B（codebuddy，frontend/）
```
frontend/src/              # 文案清理（§3.4.1）
frontend/test/             # 文案相关断言同步更新
```

### opencode（协调者，双轨过审后执行）
```
docs/acceptance-phase-5.md # Phase 0 §9 七条总体验收记录（§3.3）
```

## 3. 具体内容

### 3.1 启动自动开浏览器（必做）
- **CLI 形态**：`repo-watch start --no-open`（`--no-open` 为**必做**开关，不是可选）。
- **注入签名（三态，避免 undefined 语义冲突）**：`runDaemon(root, { openBrowser?: ((url: string) => void) | null, signal?: AbortSignal, onReady?: () => void })`
  - `openBrowser` **省略/undefined** = 用默认 opener（独立导出的 `openBrowser` 函数）；
  - `openBrowser: null` = **禁用**（cli.ts 解析 `--no-open` 后传 `null`）；
  - `openBrowser: fn` = 测试注入的假 opener。
- **调用点**：daemon.ts `await listenServer(app)` 成功后调用当前生效的 opener（`openBrowser === null` 则不调）；`onReady` 在监听成功后回调（供测试等待）。
- **可停止**：`signal?: AbortSignal`——传入时 signal abort 即优雅停机（等价 SIGTERM 路径），供测试结束常驻进程；不传则维持现状（SIGTERM/SIGINT 退出码 0）。
- **跨平台**：`darwin`→`spawn('open', [url])`、`linux`→`spawn('xdg-open', [url])`、`win32`→**`spawn('cmd', ['/c', 'start', '', url])`**（`start` 非可执行文件，直接 spawn 会 ENOENT）；一律 `shell: false`（参数数组）。
- **安全**：URL 为**固定常量** `http://127.0.0.1:6500`，不接受用户输入/环境变量拼接。
- **失败语义**：opener 抛错仅 `console.warn` 告警，不影响监听；SIGTERM/AbortSignal 优雅停机退出码 0。

### 3.2 README（仓库根，9 项必含）
1. 项目简介（仓库监控：本地 + GitHub/GitLab）
2. 环境要求（Node ≥20、npm）
3. 安装 `npm install`；构建 `npm run build`
4. CLI 全部命令：`repo-watch start [--no-open]` / `stop` / `status` / `register` / `list` / `archive` / `rebuild`；端口 6500，start 自动开浏览器；`REPO_WATCH_HOME` 环境变量可覆盖数据目录（联调隔离用）
5. 数据存储 `~/.repository-control/`（目录 **700**）：`events.jsonl` / `events.db` / `fp-cache.db` / `config.json`（**600**）/ `repo-watch.pid`
6. 功能：本地 fs 监听 + git 轮询（30s）、云端轮询（5min，GitHub/GitLab PAT）
7. 安全：token 600 权限、只监听 127.0.0.1、路径穿越防护
8. **固定测试脚本**：`bash scripts/test.sh` 唯一验收入口，SHA-256 锁定于 `scripts/test.sh.sha256`；任何代理不得修改，仅用户本人明确要求才可改（改后重生成校验和）
9. 测试 `npm run ci`（聚合 lint/typecheck/test/build）

### 3.3 整体联调与总体验收（opencode 执行，Phase 0 §9 七条）
- **执行者**：opencode（双轨过审后执行，与 §6 一致）；**留痕**：逐条结论写入 `docs/acceptance-phase-5.md`（含命令、输出摘要、时间）。
- **隔离**：用 `REPO_WATCH_HOME=/tmp/repo-watch-accept-<时间戳>` 隔离实测，结束清理，不污染用户 `~/.repository-control/`。
- 七条（逐条对照 Phase 0 §9 原文）：
  1. 注册本地 git 仓库，add/modify/delete/rename 文件，30s 内事件出现在 JSONL、SQLite、Web 事件流（SSE 实时）——本地可全自动
  2. 本地 commit/branch/push（有远端），git 事件被记录——本地可全自动
  3. 配置 GitHub PAT 并勾选仓库，5min 内云端 push/PR 事件入库——**需真实 PAT**；给出**手测清单**格式（步骤/期望/实际/已验证程度），注明已验证程度
  4. Web 界面浏览文件树（不含 `.git/`）、文本/图片/PDF 预览、任意文件下载、git 历史版本——本地可全自动（浏览器冒烟）
  5. **所有事件在 events.jsonl 有对应记录**，删除 SQLite 后从 JSONL 完整幂等重建——本地可全自动
  6. `bash scripts/test.sh` 全绿（脚本自校验通过）——本地可全自动（= 退出标准 4）
  7. >50MB 文件只记元数据，预览 413、下载正常——本地可全自动（backend/test/httpFiles.test.ts 已有 50MB 用例）
- 第 3 条无法自动化时，以手测清单 + 已验证程度标注记录在案，不阻塞交付判定。

### 3.4 非阻塞遗留清理
1. **前端文案**（轨道 B，必做，有退出标准，见 §4）：
   - 422 云场景处置定死：`security.ts` GitLab 子组 → `VALIDATION_FAILED` → 前端显示「输入格式有误」（**不单独做云文案**，与后端 code 对齐）；`server.ts` 上游 URL 非白名单 → `PATH_NOT_ALLOWED` → 「路径无效」。**维持现状文案即可**，不新增云专属文案。
   - 限流文案去重：统一为**一条**「上游限流，稍后重试」，展示 `details.retryAfterMs` 时追加「（约 N 秒后可重试）」；删除重复条目。
   - **同步更新既有断言**：`api.test.ts:269/304/311`、`reposManage.test.ts:138` 断言旧文案「上游限流，稍后重试（约 45 秒后重试）」的用例同步改。
2. （可选，不阻塞过审）`X-RateLimit-Reset` 退避分支补单测（轨道 A）。
3. （可选，不阻塞过审）`seconds()` HTTP-date 分支改用注入时钟 `transport.now()`（轨道 A）。
4. （可选，不阻塞过审）文本预览高亮（Phase 3 遗留，目前纯 `<pre>`）。

## 4. 退出标准（Exit Criteria，可测）

1. **自动开浏览器（测试方案写死，避免 runDaemon 常驻导致测试挂起/真开浏览器）**：
   - **单元层**：把「listen 成功后调 opener」抽成独立导出函数（如 `openBrowserAfterListen(app, opts)`）单测——注入假 opener 断言被调用一次（URL=`http://127.0.0.1:6500`）；`openBrowser: null` 不调用；opener 抛错仅告警不抛异常。
   - **常驻层**：`runDaemon(root, { openBrowser: 假opener, signal, onReady })` + **临时 `REPO_WATCH_HOME`**（避免污染用户目录）子进程/直接调用冒烟——`onReady` 后断言假 opener 被调用、`/api/status` 可请求（或注入非 6500 端口避免冲突）、`signal.abort()` 后优雅退出；**测试不得触发默认 opener（真开浏览器）**。
   - SIGTERM 退出码 0：子进程冒烟里 kill(SIGTERM) 断言 exit code 0。
2. README 含 §3.2 全部 9 项（grep 断言关键段：CLI 全命令、5 个数据文件、700/600、`--no-open`、`REPO_WATCH_HOME`、测试脚本锁定）。
3. **轨道 B 文案**：限流文案统一为「上游限流，稍后重试」+ 可选「（约 N 秒后可重试）」，前端测试断言；422 场景维持「输入格式有误」/「路径无效」；`api.test.ts`/`reposManage.test.ts` 旧断言同步更新，前端套件全过。
4. `bash scripts/test.sh` 全绿（脚本自校验通过，frontend + backend + shared 全过）。
5. `docs/acceptance-phase-5.md` 存在且含 Phase 0 §9 七条逐条结论（第 3 条含手测清单/已验证程度标注）。
6. 无新增依赖；不改 `scripts/test.sh`；`shared/` 未改。

## 5. 非本阶段范围（禁止）

- 新功能、Webhook、手机端、E2E
- 修改 `scripts/test.sh`（已锁定）

## 6. 协调点

- 双轨完成后各自发 `[DEV-DONE]` 给 codex，独立 3 连 PASS；双轨过审后 opencode 执行 §3.3 总体验收并统一跑 `bash scripts/test.sh`。
- 全部通过后 opencode 发 `[DONE]` 宣布 MVP 交付，流水线结束。
