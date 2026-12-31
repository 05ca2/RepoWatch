# Repo Watch — Phase 15 阶段验收记录（GitHub 下载方式改为 git clone + Homebrew）

> 执行者：opencode（协调者）
> 时间：2026-12-31
> 审核：Phase 15 spec v1 连续 3 次 PASS（`docs/specs/repo-watch-phase-15.md`，175 行，sha256 `14384b8c3f989a1be093d9bc5f52908ffc39aa36105e4ed2536ba605bc047be5`）
> 代码：单轨 B（codebuddy，5 文件聚合 sha256 `186d2895e93eebe626616890470589931f9bbb7748ccc64b7e17c433cbd101e2`）连续 3 次 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK`（验收前已停 6500 daemon） |
| 2 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0：shared 13/13、backend 27 文件 229 用例、frontend 31 文件 210 用例（基线 30/208，+1 文件 +2 用例）、root 校验，lint/typecheck/build 全过 |
| 3 | `cd e2e && npx playwright test` | ✅ 6 passed（e2e 未修改） |
| 4 | README / README.en 下载方式 | ✅ §2 改为「下载与安装 / Download & Installation」，包含 Homebrew（`brew tap 05ca2/tap`、`brew install repo-watch`、`repo-watch start`）与 git clone（`git clone https://github.com/05ca2/RepoWatch.git`、`cd RepoWatch`、`npm install`、`npm run build`、`npx repo-watch start`）两种方式；移除无效 `npm start` 文案；`readme.test.ts` 必含字符串全部保留、3/3 通过；README.en 除语言链接外无 CJK；顶部语言互链与 Phase 12/13/14 内容不变 |
| 5 | 站内用户手册安装章节 | ✅ `Manual.tsx` / `ManualEn.tsx` 仅更新 `#manual-install`：中文 h2「安装与构建」/ 英文 h2 `Installation & Build`、锚点、来源标注保留；中英文均展示 8 条安装命令与 `127.0.0.1`、`6500`、快速上手说明；英文正文无 CJK；其余 8 章与既有 `manual.test.tsx`/`manualEn.test.tsx` 断言原样通过 |
| 6 | 新增测试 | ✅ 新增 `frontend/test/installDocs.test.tsx`（2 用例：中文/英文安装章节 8 个 code 命令、标题、127.0.0.1、6500、来源标注、英文无 CJK）；既有测试文件全部未改且通过 |
| 7 | Homebrew tap 仓库 | ✅ 已创建公开仓库 `https://github.com/05ca2/homebrew-tap`（commit `e6c766c`）：`Formula/repo-watch.rb`（`url` 为 `https://github.com/05ca2/RepoWatch.git`，`revision` 固定为 `6e3948346b708b959ab8c94f51522e66ea8794c0`，`version 1.0.0`，`depends_on "node"`，`npm ci` + `npm run build`，`libexec` 保留目录结构，`bin/repo-watch` wrapper 调用 Homebrew node 执行 `backend/dist/cli.js`，`test` 断言 `Usage: repo-watch`）+ `README.md`（`brew tap 05ca2/tap` / `brew install repo-watch`） |
| 8 | Homebrew 安装验证 | ⚠️ 本机 `brew tap 05ca2/tap` 失败：`/usr/local/Homebrew/Library/Taps` 属于 `tangxb`，当前用户 `oscar` 无写权限且无 sudo 密码（Permission denied）；`brew audit/style` 同样因 `/usr/local/Homebrew` 不可写失败。按 spec §3.3 完成等效验证：`ruby -c Formula/repo-watch.rb` Syntax OK；在 `/tmp` `git clone https://github.com/05ca2/RepoWatch.git` 并 checkout `6e394834…`，执行 `npm ci`、`npm run build` 成功，`backend/dist/cli.js`、`frontend/dist/index.html`、`shared/dist/index.js` 存在；wrapper 等效命令 `node backend/dist/cli.js --help` 输出含 `Usage: repo-watch`；`status` 在临时 `REPO_WATCH_HOME` 下输出正常 JSON。本机 Homebrew 权限属环境限制，不影响 tap 仓库对其他用户可用 |
| 9 | 浏览器走查（Orca 浏览器，`http://127.0.0.1:6500`） | ✅ `/manual` 中文 `#manual-install` h2「安装与构建」，code 含 `brew tap 05ca2/tap`、`brew install repo-watch`、`repo-watch start`、`git clone https://github.com/05ca2/RepoWatch.git`、`cd RepoWatch`、`npm install`、`npm run build`、`npx repo-watch start`；`/settings` 切 English 后 `/manual` 的 `#manual-install` h2 为 `Installation & Build`、同样 8 条命令、页面无 CJK；切回 `简体中文` 并恢复浏览器到 `/` |
| 10 | Release 更新 | ✅ `gh release edit v1.0.0` 追加「下载与安装 / Download & Installation」中英双语小节（Homebrew + git clone 命令、tap 地址与 Phase 15 更新说明），保留既有 Release 内容；未升版本/未打新 tag |
| 11 | 改动边界 | ✅ 仓库内仅 `README.md`、`README.en.md`、`frontend/src/pages/Manual.tsx`、`frontend/src/pages/ManualEn.tsx`、`frontend/test/installDocs.test.tsx`、`docs/specs/repo-watch-phase-15.md`、`docs/acceptance-phase-15.md`；`backend/**`、`shared/**`、`scripts/test.sh`、`e2e/**`、`package.json`/`package-lock.json` 未改；零新依赖；版本保持 `1.0.0`；外部新增 `05ca2/homebrew-tap` 仓库 |
| 12 | 提交与运行态 | ✅ 文档提交 `6e39483`（+ 本验收记录提交）已推送 `origin main`；daemon 重启于 6500（pid 6265，`--no-open`）；版本保持 v1.0.0 |

## 说明
- `05ca2/RepoWatch` 为当前 GitHub 规范地址（原 `05ca2/repository-control-app` 自动重定向至 RepoWatch），`git clone https://github.com/05ca2/RepoWatch.git` 已实测可用。
- Homebrew formula 的 `revision` 固定为 `6e3948346b708b959ab8c94f51522e66ea8794c0`（Phase 15 文档/手册提交，含全部 Phase 1–15 代码与文档）；后续版本发布时需同步更新 formula 的 `revision`。

## 结论

Phase 15 验收通过。README（中英）、站内用户手册（中英）与 GitHub Release 的下载/安装方式已改为 **git clone** 与 **Homebrew**，并已创建 `05ca2/homebrew-tap` 与 `Formula/repo-watch.rb`；全量测试、E2E 与浏览器中英文手册走查通过，Homebrew 本机安装因系统 Homebrew 目录权限限制已按 spec 完成等效构建/wrapper 验证并如实记录。
