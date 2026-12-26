# Repo Watch — Phase 1 Spec：后端监控引擎 + Event Store + CLI

> 状态：待 codex 审核（需连续 3 次 PASS 后方可 dispatch pi）
> 依据：Phase 0 总体 spec `docs/specs/repo-watch-phase-0.md`（v5，已过审）
> 产出方：pi（后端）
> 审核者：codex

---

## 1. 本阶段范围

搭建 monorepo 骨架，实现后端核心：**shared 类型包、Event Store（JSONL+SQLite 双写）、本地仓库监控引擎（chokidar fs 监听 + git 轮询）、CLI**。本阶段**不含**任何 HTTP API / SSE / 文件预览（属 Phase 2），不含前端、不含云端。

## 2. 交付物清单

```
repository-control-app/
├── package.json            # npm workspaces 根
├── tsconfig.base.json
├── shared/
│   ├── package.json
│   └── src/
│       ├── event.ts        # Event / EventDetail 判别联合 + zod schema
│       ├── repository.ts   # Repository（含 archived）+ zod schema
│       └── index.ts
├── backend/
│   ├── package.json
│   └── src/
│       ├── config.ts        # ~/.repository-control 路径、700/600 权限、原子写
│       ├── store/
│       │   ├── eventStore.ts    # 单写者队列 + JSONL/SQLite 双写 + 崩溃恢复 + 重建
│       │   ├── jsonl.ts         # append + fsync + 半行截断
│       │   └── db.ts            # better-sqlite3，events(id UNIQUE, seq, ...)、repos、fp_cache
│       ├── watch/
│       │   ├── watcher.ts       # chokidar 封装：add/modify/delete/rename 事件归一化
│       │   ├── fingerprint.ts   # 文件指纹缓存（size+mtime+inode+首64KB hash）
│       │   ├── renameMatcher.ts # 500ms 窗口关联（inode 优先 → size+首块hash → 同目录放宽）
│       │   ├── debounce.ts      # 200ms 去抖（编辑器原子保存→modify）
│       │   └── gitPoller.ts     # 30s 轮询：commit/branch/tag + push/fetch 判定
│       ├── git/
│       │   └── pushDetect.ts    # remote-tracking reflog：update by push / fetch 判定 + merge-base 对齐 + checkpoint 游标
│       ├── registry.ts          # 仓库注册/软删除/恢复（本阶段仅内存+config.json 持久化，无 HTTP）
│       └── cli.ts               # repo-watch start|stop|status
└── scripts/test.sh         # （已锁定，禁止修改）
```

## 3. 关键技术约定（来自 Phase 0，本阶段必须遵守）

### 3.1 Event Store（双写 + 崩溃恢复）
- **单写者模型**：进程内串行写入队列，唯一 writer 分配全局递增 `seq`，先 JSONL（带 `\n` + `fsync`）后 SQLite（同事务 `INSERT`）。JSONL 为权威源。
- **崩溃恢复**：启动时截断 JSONL 半行；以 JSONL 最大 seq 为准重放补齐 SQLite 尾部缺失；按 `id`（uuid）`INSERT OR IGNORE` 幂等去重。
- **重建**：`eventStore.rebuild()` 从 JSONL 全量重建 SQLite（幂等）。

### 3.2 fs 监听与 rename 关联
- chokidar 监听仓库根（`ignoreInitial: true`，排除 `.git/`、`node_modules/`）。
- **指纹缓存**：事件前记录 `{ path, size, mtimeMs, inode, firstChunkHash }`（首 64KB sha1，仅 ≤50MB 可读文件），存内存 + `fp-cache.db`。
- **rename 判定**：`unlink` 取指纹暂存，500ms 窗口内 `add` → ① inode 相同 = rename（最可靠）② 否则 size 相等且 firstChunkHash 相等 = rename（similarity 1.0）③ 同目录放宽阈值；无法关联 = 独立 delete+add。
- **去抖**：同路径 200ms 内重复事件合并；编辑器原子保存识别为 `modify`。

### 3.3 git 轮询（30s）与 push/fetch 判定
- 每 30s 对每个 isGit 仓库：检测新 `commit`（`git log` 自上次 HEAD）、`branch`/`tag` 的 create/delete。
- **push/fetch**：读 `git reflog show refs/remotes/origin/<branch>`——
  - 记录动作 `update by push` → push 事件（取 fromHash/toHash）；
  - `fetch ...: fast-forward` / `pull` → fetch 事件（**不**记 push）；
  - 对齐校验：`git merge-base --is-ancestor <toHash> <localBranch>`（兼容 push 后又新 commit）；
  - 多次 push：以最后已处理 reflog 位置（toHash+时间戳）为 checkpoint，逐条生成事件并去重；
  - reflog 关闭/bare：降级只记 fetch 并标注。
- 无 remote 的纯本地仓库：不产生 push 事件。

### 3.4 路径与安全（本阶段相关部分）
- 注册本地仓库时 `realpath` 规范化并校验存在性与可读性。
- watcher/git 调用一律**参数数组**（不拼 shell）；路径拒绝 NUL/控制字符。
- `~/.repository-control/` 目录 700；`config.json` 600 原子写；`events.jsonl`/`events.db`/`fp-cache.db` 继承目录权限。

### 3.5 CLI
- `repo-watch start`：启动守护进程，写 `repo-watch.pid`（防多实例），端口冲突/已运行则报错；本阶段**不启动 HTTP**（Phase 2 才加），仅运行 watcher+poller 并写事件。
- `repo-watch stop`：读 pid 优雅停机（flush 队列、关闭 watcher/db）。
- `repo-watch status`：输出运行态、pid、各仓库 `lastSyncedAt`、事件计数。

## 4. 接口约定（供 Phase 2/3 使用，本阶段定型）

- `shared/src/event.ts` 导出**完整** `EventDetail` 判别联合与 zod schema：含 `FileAction`（add/modify/delete/rename）、`GitAction`（commit/push/pull/fetch/merge/branch/tag）、`CloudAction`（cloud_push/pr_open/pr_merge/pr_close/issue_open/issue_close）。**本阶段一次定义完整**（含 CloudAction，虽是 Phase 4 才产生），避免 Phase 4 再改共享契约。
- `shared/src/repository.ts` 导出 `Repository`（含 `archived:boolean`）、`RepositorySchema`。
- **rename 事件字段约定**：顶层 `filePath` = **newPath**；`detail` 为 `{ action:"rename", oldPath, newPath, similarity }`。
- 后端对 `EventStore` 暴露：`append(event): Event`（自动分配 seq/id/timestamp 若缺）、`query(filter): Page<Event>`、`rebuild(): void`、`lastSeq(): number`。
- 这些类型与方法签名是 Phase 2 REST 与 Phase 3 前端的契约基础，**不得在本阶段之后随意变更**（变更需重新过审）。

## 4.1 初始基线（首次启动行为）

- **原则**：watcher/gitPoller 首次启动**只建立基线、不把历史重放为事件**——即不把注册时刻之前的 commit/branch/tag/文件当作"新事件"。
- **基线内容**：每仓库记录 `{ headCommit, branches[], tags[], remoteReflogCheckpoint, fsSnapshotAt }`。
  - gitPoller 首次运行：记录当前 HEAD、branch/tag 集合、remote-tracking reflog 当前最新位置（toHash+时间戳）为 checkpoint；此后只上报**基线之后**的新变化。
  - watcher（chokidar `ignoreInitial:true`）：首次扫描不产事件，仅建指纹缓存。
- **基线持久化**：存 SQLite `repo_state` 表（或 config.json 对应字段）；重启后读取基线继续监控，不重建、不重放历史。

## 4.2 rename 判定（固定阈值，可复现）

`renameMatcher` 判定顺序与数值：
1. **inode 相同**（`dev`+`ino` 一致）→ rename，similarity = 1.0（最可靠，同卷 move/rename）。
2. 否则 **`size` 相等 且 `firstChunkHash` 相等**（首 64KB sha1）→ rename，similarity = 1.0。
3. 否则 **同目录**（`dirname(old)==dirname(new)`）且 `size` 相等 → rename，similarity = 0.9（同目录放宽）。
4. 以上均不满足 → 独立 `delete` + `add`。
窗口 **500ms**；`unlink` 取指纹暂存。编辑器**原子保存**（临时文件先写再 rename 覆盖目标）特征：目标路径先 `unlink` 后紧跟同路径 `add`（或临时名 rename 到已存在路径）→ 归为 `modify` 而非 rename/delete+add（200ms 去抖窗口内同路径只发一个 modify）。

## 4.3 测试脚本与 workspace 覆盖（不修改 scripts/test.sh）

- 根 `package.json` 定义：`"ci": "npm run lint -ws && npm run typecheck -ws && npm run test -ws && npm run build -ws"`（`-ws` 覆盖 shared/backend/frontend 所有 workspace）。
- 各 workspace 提供 `lint`/`typecheck`/`test`/`build` 脚本；`scripts/test.sh` 的 `run_node_suite` 检测到根 `ci` 即整体执行，从而覆盖 shared（**不修改 scripts/test.sh**）。
- vitest 配置 `passWithNoTests: false`，且 Phase 1 必须提供真实测试（满足退出标准 1–6），不允许空测试通过。

## 4.4 CLI 与端口

- **本阶段不启动 HTTP，也不占用 6500 端口**；6500 端口冲突检查延后到 Phase 2（HTTP server 启动时检查）。
- `repo-watch` bin 入口：`backend/package.json` 的 `bin.repo-watch` → `dist/cli.js`（shebang），经根 workspace 链接。
- `start` 写 `repo-watch.pid`（含进程启动时间戳）；`status`/`stop` 前校验 pid 存活，**陈旧 pid**（进程不存在）自动清理并提示。

## 5. 退出标准（Exit Criteria，可测）

1. **fs 事件集成测试**：在临时 git 仓库依次 add / modify / delete / rename（同 inode move、同内容 copy+delete、真 delete 三用例）文件，断言对应事件正确写入 JSONL 与 SQLite，action/filePath/oldPath/detail 正确，seq 全局连续无缺口。
2. **git 事件集成测试**：临时仓库 commit → 记 `commit`（含 hash/message/filesChanged/insertions/deletions）；建/删 branch、tag → 记对应事件。
3. **push/fetch 判定集成测试**：模拟 fetch（远端新增提交）→ 断言记 fetch 不记 push；模拟本地 push（reflog 出现 `update by push`）→ 断言记 push 且 fromHash/toHash 正确；模拟 push 后又新 commit（本地 HEAD 领先 toHash）→ 断言仍记 push（merge-base 通过）。
4. **崩溃恢复测试**：写若干事件后强杀进程（模拟 JSONL 半行 / SQLite 缺尾部），重启后断言 seq 连续、SQLite 与 JSONL 一致。
5. **重建幂等测试**：删除 SQLite，调用 `rebuild()`，断言从 JSONL 完整重建且重复运行结果一致（按 id 去重）。
6. **CLI 测试**：start（写 pid、防多实例）→ status（输出状态）→ stop（优雅退出、清理）。
7. **测试脚本覆盖**：根 `ci` 脚本聚合所有 workspace 的 lint/typecheck/test/build，`bash scripts/test.sh` 全绿（含 shared），脚本自校验通过；vitest 必须含真实测试（非 passWithNoTests）。
8. **初始基线测试**：注册含历史 commit/branch/tag 的仓库并首次启动，断言**不产生**历史事件、只建立基线；基线后新增 commit/branch 才被记录。

## 6. 非本阶段范围（禁止提前实现）

- 任何 HTTP server / REST / SSE（Phase 2）
- 文件预览/下载/history（Phase 2）
- 前端（Phase 3）
- 云端 GitHub/GitLab 轮询、凭据（Phase 4）

## 7. 给 pi 的实现提示

- 依赖：`fastify`（Phase 2 才用，可先装）、`better-sqlite3`、`chokidar`、`simple-git`、`zod`、`undici`（Phase 4）；dev：`vitest`、`typescript`、`@types/node`、`eslint`。
- `better-sqlite3` 为原生模块，注意 Node 版本（建议 ≥18）。
- 所有 git 操作用 `simple-git` 或 `child_process.spawn`（参数数组），禁止 `exec` 拼字符串。
- 测试用 `vitest`，临时仓库用 `fs.mkdtemp` + `simple-git` 构造。
