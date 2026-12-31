# Repo Watch — Phase 15 Spec v1：GitHub 下载方式改为 git clone + Homebrew

> 状态：v1，待 codex 审核（连续 3 次 PASS 后方可 dispatch）
> 基线：v1.0.0 + Phase 14（commit `74d1eb5`）
> 轨道：**单轨 B（codebuddy）**：`README.md`、`README.en.md`、`frontend/src/pages/Manual.tsx`、`frontend/src/pages/ManualEn.tsx`、新增 `frontend/test/installDocs.test.tsx`；opencode 负责创建 Homebrew tap 仓库（`05ca2/homebrew-tap` + `Formula/repo-watch.rb`）、验收与 Release 更新
> 验收：opencode（固定 `scripts/test.sh` + e2e + Homebrew tap 实测 + 浏览器走查 + `docs/acceptance-phase-15.md` + Release 更新）

---

## 1. 背景与目标

用户指令（2026-12-31）：**把 GitHub 中的下载方式改为 git clone 和 Homebrew**。

当前 README / 站内用户手册的「安装与构建」只写 `npm install` / `npm run build`，且提到不存在的 `npm start`。本阶段改为清晰提供两种下载/安装方式：

1. **Homebrew**（推荐，一条命令安装 `repo-watch` 可执行文件）：
   ```bash
   brew tap 05ca2/tap
   brew install repo-watch
   repo-watch start
   ```
2. **git clone**（源码方式）：
   ```bash
   git clone https://github.com/05ca2/RepoWatch.git
   cd RepoWatch
   npm install
   npm run build
   npx repo-watch start
   ```

并实际创建可用的 Homebrew tap 仓库 `05ca2/homebrew-tap`（含 `Formula/repo-watch.rb`），确保 `brew tap 05ca2/tap && brew install repo-watch` 可安装并运行 `repo-watch --help`。

不改变应用功能/API/数据库/版本号（保持 `1.0.0`）；不新增依赖；不修改 `scripts/test.sh` 与 `e2e/**`；不修改既有测试文件（只新增测试文件）；不修改 `package.json`/`package-lock.json`。

---

## 2. 交付物与边界

### 单轨 B（codebuddy，文档 + 站内手册）
```
README.md                                   # §2 改为「下载与安装」：Homebrew 与 git clone 两种方式；保留 readme.test.ts 必含字符串
README.en.md                                # 同步英文版 §2 Download & Installation（Homebrew + git clone）
frontend/src/pages/Manual.tsx               # manual-install「安装与构建」章节改为 Homebrew + git clone 两种方式（保留 h2 标题逐字、锚点 manual-install、来源标注）
frontend/src/pages/ManualEn.tsx             # 英文手册 manual-install 同步（保留 h2 "Installation & Build"、锚点）
frontend/test/installDocs.test.tsx          # 新建：断言 zh/en 手册安装章节包含 Homebrew 与 git clone 命令及关键文案
```
- **禁止**：改 `backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 依赖与版本；改任何既有测试文件（`manual.test.tsx`/`manualEn.test.tsx`/`readme.test.ts` 等原样保留）；改既有 zh/en 其它章节文案与锚点；新增依赖。

### opencode（验收阶段，外部仓库/发布）
```
05ca2/homebrew-tap（GitHub 新仓库，公开）
  Formula/repo-watch.rb                     # Homebrew formula（见 §3.3）
  README.md                                 # 简短 tap 使用说明（brew tap 05ca2/tap; brew install repo-watch）
GitHub Release v1.0.0 notes                 # 补充「下载与安装 / Installation」：git clone 与 Homebrew 两种方式（中英双语）
docs/acceptance-phase-15.md                 # 验收记录
```

---

## 3. 契约

### 3.1 README.md / README.en.md「下载与安装」

- `README.md` §2 标题改为 `## 2. 下载与安装`（`README.en.md` 对应 `## 2. Download & Installation`），内容必须包含：
  - **Homebrew** 方式（推荐）：
    ```bash
    brew tap 05ca2/tap
    brew install repo-watch
    repo-watch start
    ```
    说明：安装后提供 `repo-watch` 命令（支持 `repo-watch start [--no-open]` 等全部 CLI 子命令，数据目录默认 `~/.repository-control`）；要求 macOS + Homebrew，formula 依赖 `node`。
  - **git clone** 方式（源码）：
    ```bash
    git clone https://github.com/05ca2/RepoWatch.git
    cd RepoWatch
    npm install
    npm run build
    npx repo-watch start
    ```
    说明：构建后可用 `npx repo-watch start`（或 `node backend/dist/cli.js start`）启动本机服务；服务仅监听 `127.0.0.1`，端口固定 **6500**，`start` 成功后自动打开浏览器。
  - 保留环境要求（`Node.js **≥ 20**`、npm；Homebrew 方式由 formula 自动处理 Node 依赖）与既有 `backend/test/readme.test.ts` 全部必含字符串：`start/stop/status/register/list/archive/rebuild/--no-open`、`6500`、`REPO_WATCH_HOME`、`events.jsonl/events.db/fp-cache.db/config.json/repo-watch.pid`、`700`、`600`、`30s`、`5min`、`127.0.0.1`、`bash scripts/test.sh`、`scripts/test.sh.sha256`、`不得修改`、`npm run ci`、`Node.js **≥ 20**`。
  - 不再保留无效的 `npm start` 文案（该 script 不存在）；中文 README 保留「安装与构建」关键词出现（如需要可写「下载与安装（构建）」）以兼容可能的全文检索。
- `README.en.md` 同步英文内容，含 `git clone https://github.com/05ca2/RepoWatch.git`、`brew tap 05ca2/tap`、`brew install repo-watch`、`npx repo-watch start`；顶部语言互链保持不变。
- `README.md` / `README.en.md` 顶部语言互链、Phase 12/13/14 既有内容保持不变。

### 3.2 站内用户手册「安装与构建」章节

- `Manual.tsx` 的 `section#manual-install`（h2 仍为逐字 `安装与构建`）内容更新为两种方式：
  - **Homebrew**：展示 `brew tap 05ca2/tap`、`brew install repo-watch`、`repo-watch start` 三行 code；
  - **git clone**：展示 `git clone https://github.com/05ca2/RepoWatch.git`、`cd RepoWatch`、`npm install`、`npm run build`、`npx repo-watch start` 五行 code；
  - 保留说明：服务仅监听 `127.0.0.1`、端口固定 `6500`、`start` 成功后自动打开浏览器、首次使用见「快速上手」；保留 `<p className={styles.source}>来源：README §2</p>`（英文版 `Source: README Section 2`）。
  - 不得修改 9 个 h2 逐字/顺序、锚点、单 h1、无 `<main>`、既有 `manual.test.tsx` / `manualEn.test.tsx` 断言所依赖的任何内容（`manual-cli`/`manual-storage`/`manual-features`/`manual-security`/`manual-testing`/`manual-quickstart` 均保持不变）。
- `ManualEn.tsx` 的 `section#manual-install`（h2 仍为 `Installation & Build`）同步英文版 Homebrew + git clone 内容，保持正文无 CJK。

### 3.3 Homebrew tap 仓库 `05ca2/homebrew-tap` 与 Formula

- 新建公开 GitHub 仓库 `05ca2/homebrew-tap`（默认分支 `main`），包含：
  - `Formula/repo-watch.rb`：
    ```ruby
    class RepoWatch < Formula
      desc "Local and cloud repository monitoring platform with web UI"
      homepage "https://github.com/05ca2/RepoWatch"
      url "https://github.com/05ca2/RepoWatch.git",
          revision: "<本阶段文档提交的 commit sha>"
      version "1.0.0"
      license :cannot_represent
      depends_on "node"

      def install
        system "npm", "ci"
        system "npm", "run", "build"
        libexec.install Dir["*"]
        (bin/"repo-watch").write <<~EOS
          #!/bin/bash
          exec "#{Formula["node"].opt_bin}/node" "#{libexec}/backend/dist/cli.js" "$@"
        EOS
        chmod 0755, bin/"repo-watch"
      end

      test do
        assert_match "Usage: repo-watch", shell_output("#{bin}/repo-watch --help")
      end
    end
    ```
    说明：`revision` 固定为 Phase 15 文档提交 commit sha（含 README/Manual 更新与最新代码）；`libexec` 保留仓库目录结构（`backend/dist/cli.js` 通过 `../../frontend/dist` 定位前端静态文件）；`bin/repo-watch` wrapper 调用 Homebrew `node` 执行 `backend/dist/cli.js`。
  - `README.md`：简短说明 `brew tap 05ca2/tap`、`brew install repo-watch`、`repo-watch start` 与仓库链接。
- 验收时 opencode 执行并记录：
  - `gh repo create 05ca2/homebrew-tap --public` 并推送 formula/README；
  - `HOMEBREW_NO_AUTO_UPDATE=1 brew tap 05ca2/tap`；
  - `HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_FROM_API=1 brew install 05ca2/tap/repo-watch`（或 `brew install repo-watch`）成功安装；
  - `repo-watch --help` 输出含 `Usage: repo-watch`；可选 `repo-watch status` 正常；
  - 若本地 Homebrew 环境因网络/缓存原因无法完成安装，须至少完成 `ruby -c Formula/repo-watch.rb`、formula 中 `npm ci && npm run build` + wrapper 逻辑的本地等效验证，并在验收文档中如实说明原因；不得伪造成功。
- 不修改本仓库的 `package.json`/`package-lock.json`/`scripts/test.sh`/`e2e/**`。

### 3.4 Release 更新（opencode 验收时执行）

- `gh release edit v1.0.0`：在中英双语说明中补充「下载与安装 / Download & Installation」小节，列出 Homebrew（`brew tap 05ca2/tap`、`brew install repo-watch`）与 git clone（`git clone https://github.com/05ca2/RepoWatch.git` + `npm install`/`npm run build`/`npx repo-watch start`）两种方式，并说明 Homebrew tap 地址 `https://github.com/05ca2/homebrew-tap`；保留既有 Release 内容。

---

## 4. 测试计划

### 单轨 B（codebuddy）
- 新增 `frontend/test/installDocs.test.tsx`：
  1. 默认 zh 渲染 `<Manual />`：`#manual-install` 存在且 h2 为 `安装与构建`；该 section 的 `code` 文本包含 `brew tap 05ca2/tap`、`brew install repo-watch`、`repo-watch start`、`git clone https://github.com/05ca2/RepoWatch.git`、`cd RepoWatch`、`npm install`、`npm run build`、`npx repo-watch start`；文本包含 `127.0.0.1`、`6500`、`来源：README §2`。
  2. 英文模式（预置 `repo-watch-language='en'`，`LanguageProvider` 包裹 `<Manual />`）：`#manual-install` h2 为 `Installation & Build`；同样包含上述 8 个 code 文本与 `127.0.0.1`、`6500`、`Source: README Section 2`；正文无 CJK。
- 既有测试全部原样通过（不修改任何既有测试文件）；`backend/test/readme.test.ts` 通过。
- 自测（PATH=/Users/oscar/.nvm/versions/node/v26.15.1/bin:$PATH）：`cd frontend && npm run typecheck && npm run lint && npm run build && npm test`；`shasum -a 256 -c scripts/test.sh.sha256`。

### 全量验收（opencode）
1. 停 6500 daemon → `shasum -a 256 -c scripts/test.sh.sha256` → `bash scripts/test.sh` RESULT: PASS（shared 13、backend 229、frontend 31 文件全部通过）。
2. `cd e2e && npx playwright test` → 6 passed（e2e 不改）。
3. 提交本阶段改动（README/README.en/Manual/ManualEn/新测试/spec）→ 取 commit sha。
4. 创建/推送 `05ca2/homebrew-tap`（formula revision 指向步骤 3 的 commit sha）；执行 `brew tap 05ca2/tap` + `brew install 05ca2/tap/repo-watch`（按 §3.3 记录结果）；`repo-watch --help` 验证。
5. 重启本仓库 daemon（6500）→ 浏览器走查：`/manual` 中文「安装与构建」显示 Homebrew + git clone 命令；`/settings` 切 English → `/manual` 英文 `Installation & Build` 显示同样两种方式且无中文；切回中文并恢复浏览器到 `/`；无控制台错误。
6. 更新 GitHub Release v1.0.0 中英双语说明（含 git clone + Homebrew 下载方式）；写 `docs/acceptance-phase-15.md`；commit + `git push origin main`；发送 `[DONE]`。

---

## 5. 退出标准

1. README.md / README.en.md / Manual.tsx / ManualEn.tsx 的安装方式均改为 git clone 与 Homebrew 两种，命令准确可执行；`readme.test.ts`、`manual.test.tsx`、`manualEn.test.tsx` 原样通过。
2. 新增 `installDocs.test.tsx` 全过；`bash scripts/test.sh` PASS；e2e 6 passed。
3. `05ca2/homebrew-tap` 已创建并推送 `Formula/repo-watch.rb`；按 §3.3 完成 `brew tap`/`brew install` 验证（或如实记录环境限制与等效验证）。
4. Release v1.0.0 已补充中英双语下载方式；`docs/acceptance-phase-15.md` 落盘；commit + push。
5. 边界：`backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json`、版本号 `1.0.0` 未改；零新依赖；既有测试文件未改。

## 6. 非本阶段范围

- 不改应用功能/UI（除手册安装章节文案）；不新增 release 二进制资产；不升版本/不打新 tag；不发布到 homebrew-core；不修改其它文档章节。

## 7. 协调点

- spec 连续 3 次 PASS 后，opencode 派发单轨 B（codebuddy）；契约交汇点为 README/README.en §2 标题与命令文本、Manual/ManualEn `#manual-install` 章节、Homebrew tap 名称与命令（`brew tap 05ca2/tap`、`brew install repo-watch`）。
- codebuddy 完成后向 codex 提交 `[DEV-DONE]` 并抄送 opencode，连续 3 次 PASS（FAIL 清零）后 opencode 执行全量验收（含 tap 创建/验证与 Release 更新）、提交、推送与 `[DONE]`。
