# Repo Watch — Phase 5 总体验收记录（Phase 0 §9 七条）

> 执行者：opencode（协调者）
> 时间：2026-12-25
> 隔离环境：`REPO_WATCH_HOME=/tmp/repo-watch-accept-1798197394`（验收后已清理），测试仓库 `/tmp/accept-repo-tr5cpJ`
> 前提：Phase 0–5 spec 与代码全部过 codex 连续 3 次 PASS；`scripts/test.sh` 校验和 OK

## 结论总览

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 本地文件事件（add/modify/delete/rename）30s 内入 JSONL+SQLite+SSE | ✅ PASS |
| 2 | 本地 git 事件（commit/branch/push） | ✅ PASS（commit/branch 实测；push 见附注） |
| 3 | 云端 GitHub PAT → 云端 push/PR 事件入库 | ⚠️ 手测清单（需真实 PAT，未自动化） |
| 4 | Web 文件树/预览/下载/历史 | ✅ PASS |
| 5 | JSONL 完整记录 + SQLite 可从 JSONL 幂等重建 | ✅ PASS |
| 6 | `bash scripts/test.sh` 全绿 | ✅ PASS（EXIT=0） |
| 7 | >50MB 只记元数据、预览 413、下载正常 | ✅ PASS |

## 逐条证据

### 1. 本地文件事件 ✅
- 命令：注册临时 git 仓库 → `repo-watch start --no-open` → 依次 modify `a.txt`、add `f1.txt`、rename `f1.txt→f2.txt`、delete `f2.txt`
- 证据（`GET /api/repos/:id/events`）：
  - `file modify a.txt`（sizeBytes 8）
  - `file add f1.txt`（sizeBytes 7）
  - `file rename f2.txt`（detail.oldPath=f1.txt）
  - `file delete f2.txt`
- JSONL 与 SQLite 事件数一致（8 条）；SSE `/api/events/stream` 连接成功并收到 `: ping` 心跳。
- 注：极速连续操作（<500ms 窗口内）会被 rename 关联/去抖合并，属 spec §6 设计行为，非缺陷。

### 2. 本地 git 事件 ✅
- 命令：`git commit -m "accept test"` + `git branch test-branch`，等 30s git 轮询
- 证据：`git commit`（branch=master，message=accept test）、`git branch`（refName=test-branch）
- push 附注：测试仓库无远端，push 事件按 spec 不产生（界面标注"无远端"）；push 判定逻辑（remote-tracking reflog `update by push`）已有集成测试覆盖（backend 测试套件内）。

### 3. 云端 GitHub PAT（手测清单，未自动化）
> 需真实 GitHub PAT，无法在隔离环境自动化。手测步骤：

| 步骤 | 期望 | 实际 | 已验证程度 |
| --- | --- | --- | --- |
| ReposManage 选 GitHub，输入 PAT | 保存成功，响应无 token | 未测 | 0%（凭据 CRUD 有自动化测试） |
| 点「获取仓库列表」 | 列出账号仓库，按 name 排序 | 未测 | 0% |
| 勾选一个仓库注册 | 注册成功，cloudId=owner/repo | 未测 | 0% |
| 等待 ≤5min | 云端 push/PR 事件入库（SSE/事件流可见） | 未测 | 0% |

后端 cloudPoller 逻辑（ETag+id 去重、退避、事件映射）已由 mock 上游的集成测试覆盖（backend 测试套件内 cloudPoller/cloudDaemon 用例），仅真实 PAT 端到端未验证。

### 4. Web 文件树/预览/下载/历史 ✅
- 文件树：`GET /api/repos/:id/files` → `file a.txt`、`file e.txt`（`.git/` 已排除）
- 预览：`GET /api/repos/:id/file?path=a.txt` → 200，`text/plain; charset=utf-8` + `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox`
- 下载：`GET .../file/download?path=a.txt` → 200，`application/octet-stream` + `Content-Disposition: attachment`
- git 历史：`GET .../file/history?path=a.txt&ref=<40位SHA>` → 返回历史内容 `change1`；非法 ref（`master`）→ 400

### 5. JSONL 完整 + SQLite 重建 ✅
- `events.jsonl` 8 行 = SQLite 8 条（一致）
- 删除 `events.db` → `repo-watch rebuild` → `Rebuilt SQLite index from 8 JSONL events` → SQLite 恢复 8 条（幂等）

### 6. 测试脚本 ✅
- `shasum -a 256 -c scripts/test.sh.sha256` → OK（脚本未被篡改）
- `bash scripts/test.sh` → `RESULT: PASS`，EXIT=0（backend 14 文件 84 用例、frontend 9 文件 50 用例、shared 3）

### 7. >50MB ✅
- 创建 51MB `big.bin`，预览 → 413，`{error:{code:FILE_TOO_LARGE, details:{limitBytes:52428800}}}`；下载 → 200
- 事件仅记元数据：`add big.bin`（sizeBytes=53477376，isBinary=true）

## 遗留（不阻塞交付，记录备查）
- Phase 3：文本预览为纯 `<pre>` 无语法高亮
- Phase 4：`X-RateLimit-Reset` 退避分支单测、`seconds()` HTTP-date 注入时钟（可选）
- Phase 5 轨道 A/B 非阻塞项（见 codex 报告）

## 交付判定
MVP 全部 7 条验收中 6 条自动/实测通过，第 3 条（云端真实 PAT）因需真实凭据留手测清单。判定：**MVP 交付**。
