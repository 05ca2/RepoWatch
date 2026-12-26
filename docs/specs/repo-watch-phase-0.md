# Repo Watch（仓库监控平台）— 总体 Spec / Plan（Phase 0）

> 状态：修订版 v5（已吸收 codex 第 1–4 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch 开发）
> 作者：opencode（协调者）
> 审核者：codex
> 读者：pi（后端）、codebuddy（前端）
> 变更：v5 修正开发模式 Origin 闭环（changeOrigin 不改 Origin）、软删除模型字段补齐、状态码统一（ref 非法=400）、push 对齐改用 merge-base 防漏报、术语与存储清单清理。v5.1 增量：GitAction/EventDetail 增加 `fetch`（与 pull 对齐：branch/fromHash/toHash），用于记录 git fetch 事件。

---

## 1. 产品目标

开发一款**仓库监控工具**，监控本地仓库与云端仓库（GitHub/GitLab），记录仓库中发生的**所有动作**（文件新增/修改/删除/改名、git commit/push/branch/merge、云端事件等），并：

- 在**本地生成文件**（JSONL 日志）持久记录所有事件
- 提供 **Web 应用**查看事件流、浏览仓库文件、预览/下载文件
- 架构上为**二期手机 App**（Expo/React Native）预留 API

MVP 形态：**本机常驻后端服务 + Web 界面**（localhost:6500），无需登录、不部署服务器。

## 2. 领域模型（Domain Model）

### 核心实体

```ts
Repository {
  id: string (uuid)
  name: string
  type: "local" | "github" | "gitlab"
  path?: string            // type=local：本地绝对路径（落库前 realpath 规范化）
  remoteUrl?: string       // type=github/gitlab：仓库 URL（仅允许白名单域名，见 §7）
  cloudId?: string         // 云端平台仓库 ID
  isGit: boolean
  archived: boolean        // 软删除标记，默认 false；DELETE 置 true（见 §5）
  watchOptions: { fsWatch: boolean; gitPoll: boolean; cloudPoll: boolean }
  createdAt: ISO-8601
  lastSyncedAt: ISO-8601 | null
}

Event {
  id: string (uuid)
  repoId: string           // → Repository
  seq: number              // 全局单调递增序号（见 §2.2 并发模型）
  timestamp: ISO-8601
  category: "file" | "git" | "cloud"
  action: FileAction | GitAction | CloudAction
  filePath?: string        // 相对仓库根，POSIX 分隔符
  source: "local-fs" | "local-git" | "github" | "gitlab"
  detail: EventDetail      // 判别联合，见 §2.1
}
```

### 2.1 EventDetail（按 action 的判别联合）

```ts
type EventDetail =
  | { action: "add" | "modify" | "delete"; sizeBytes: number | null; isBinary: boolean }
  | { action: "rename"; oldPath: string; newPath: string; similarity: number } // similarity 0-1
  | { action: "commit"; commitHash: string; message: string; author: string; branch: string;
      filesChanged: number; insertions: number; deletions: number }
  | { action: "push"; branch: string; fromHash: string; toHash: string; commitCount: number }
  | { action: "pull" | "fetch" | "merge"; branch: string; fromHash: string; toHash: string }
  | { action: "branch" | "tag"; refName: string; op: "create" | "delete" }
  | { action: "cloud_push"; ref: string; beforeHash: string; afterHash: string; commitCount: number; pusher: string }
  | { action: "pr_open" | "pr_merge" | "pr_close"; number: number; title: string; author: string; url: string }
  | { action: "issue_open" | "issue_close"; number: number; title: string; author: string; url: string }
```

> 所有 EventDetail 类型在 `shared/` 用 TypeScript + **zod** 定义，前后端共用；后端在写入与 API 出入口做 zod 运行时校验。

### 2.2 seq、并发与崩溃恢复

- **单写者模型**：所有事件进入进程内单一写入队列（串行），由唯一 writer 负责分配 seq（全局递增，跨仓库）与双写。
- **写入顺序**：先追加 JSONL（带 `\n`，`fsync`），再写 SQLite（同事务 `INSERT`）。JSONL 为权威源。
- **崩溃恢复**：
  - 启动时校验 JSONL 最后一行：若为**半行**（无法解析的 JSON），截断到上一个完整行尾。
  - 以 JSONL 最大 seq 为准，若 SQLite 缺失尾部 seq 区间（JSONL 成功但 SQLite 失败），重放补写。
  - **重建去重**：以 `id`（uuid）为唯一键，SQLite `INSERT OR IGNORE`（`id` 设 UNIQUE），重放幂等。

### 2.3 CloudCredential 与 FileEntry

```ts
CloudCredential {
  id: string
  platform: "github" | "gitlab"
  token: string            // PAT；仅存 config.json（见 §7），绝不入事件/日志/响应
  scopes: string[]
  createdAt: ISO-8601
}

FileEntry {               // 文件浏览视图，不落库，实时读盘
  path: string; name: string; type: "file" | "dir"
  size: number; modifiedAt: ISO-8601
  previewable: boolean     // 文本/图片/PDF 且 ≤50MB，见 §7 MIME 白名单
}
```

## 3. 存储

> 注：rename 事件顶层 `filePath` 取 **newPath**（新路径），`detail.oldPath` 存原路径、`detail.newPath` 与 `filePath` 一致。

- `~/.repository-control/`（目录权限 **700**）
  - `events.jsonl` —— **原始档案**（权威源），每行一条 Event，只追加，写后 `fsync`
  - `events.db` —— **SQLite 索引**（better-sqlite3，`id` UNIQUE）；可从 JSONL 完整重建
  - `fp-cache.db` —— 文件指纹缓存（rename 关联用，见 §6；与 events.db 同为 better-sqlite3）
  - `config.json` —— 仓库注册表 + CloudCredential（**600**，原子写入：写临时文件→`fsync`→`rename`）
- **双写策略**：见 §2.2
- **不存文件内容快照**：git 仓库用 `git show <sha>:<path>` 回看历史版本；>50MB 文件只记元数据

## 4. 架构与技术栈

```
┌────────────────────────────────────────────────────┐
│ frontend/ (codebuddy)  React + Vite SPA            │
│   Dashboard │ RepoDetail(事件流+文件浏览器) │ 管理页 │
└──────────────┬─────────────────────────────────────┘
               │ REST + SSE (127.0.0.1:6500)
┌──────────────┴─────────────────────────────────────┐
│ backend/ (pi)  Node.js + TypeScript + Fastify       │
│  ├─ Watcher 引擎：chokidar(fs 实时) + git 轮询(30s)  │
│  ├─ Cloud Poller：GitHub/GitLab API 轮询(5min)      │
│  ├─ Event Store：JSONL + SQLite 双写（单写者队列）    │
│  ├─ REST API + SSE 推送                             │
│  └─ CLI：repo-watch start|stop|status               │
├─────────────────────────────────────────────────────┤
│ shared/  TS 类型 + zod schema（Event/Repository/API）│
└─────────────────────────────────────────────────────┘
```

- **monorepo**：npm workspaces（`backend/`、`frontend/`、`shared/`）
- **后端**：Fastify + better-sqlite3 + **chokidar**（跨平台 fs 监听库）+ simple-git（git 轮询/历史）+ undici（云 API）+ zod
- **前端**：React 18 + Vite + TypeScript + React Router + TanStack Query + EventSource（SSE）
- **测试**：vitest（前后端）；后端含集成测试（造临时 git 仓库提交，断言事件落盘）；`scripts/test.sh` 跑 lint+typecheck+test+build
- **单实例与端口**：默认端口 **6500**；启动时用 `~/.repository-control/repo-watch.pid` 锁防多实例，端口被占用则报错退出并提示 `repo-watch status`；`stop` 读 pid 优雅停机，`status` 报告运行态/端口/各仓库 lastSyncedAt。启动成功后自动打开浏览器。

## 5. API 契约（REST 详述，前后端共同遵守）

> 所有请求/响应类型在 `shared/` 用 zod 定义；本节为契约摘要，zod schema 为最终准绳。

### 通用约定

- **Base**：`http://127.0.0.1:6500`
- **Content-Type 按端点形态区分**：
  - JSON API（repos/events/cloud/credentials/status 等）：请求与响应均 `application/json; charset=utf-8`，错误体统一为 §通用错误格式（JSON）
  - SSE（`/api/events/stream`）：`text/event-stream`（见 §5.1），无 JSON 错误体，握手失败用 HTTP 状态码 + JSON 错误
  - 文件预览（`/api/repos/:id/file`）：按 §7 MIME 白名单返回 `text/plain; charset=utf-8`（**所有文本/代码一律 text/plain，绝不返回 text/html**）、`image/png|jpeg|gif|webp`、`application/pdf`
  - 下载（`/api/repos/:id/file/download`）：`application/octet-stream` + `Content-Disposition: attachment`，流式
  - 历史（`/api/repos/:id/file/history`）：同预览规则（默认 `text/plain`），或 `?download=1` 走 attachment
  - 流式/二进制端点若在流开始前出错：返回对应 HTTP 状态码 + JSON 错误体；流已开始后出错只能截断连接（前端按失败处理）
- **统一错误格式**：
  ```json
  { "error": { "code": "REPO_NOT_FOUND", "message": "human readable", "details": {} } }
  ```
- **状态码**：`200` 成功；`201` 创建；`400` 参数校验失败（zod，含 `ref` 不满足 `^[0-9a-f]{40}$` 等一切 schema 违例）；`404` 资源不存在；`409` 冲突（重复注册/凭据已存在）；`410` 对已归档仓库访问文件浏览/下载/历史；`413` 文件过大（预览 >50MB）；`422` 业务不可处理（**路径安全违例**：绝对路径/符号链接逃逸/`.`git/` 访问；云端域名不在白名单）；`500` 内部错误（message 必须脱敏）
  - 区分：`ref`/`path` 的**格式**违例（zod schema）→ `400`；`path` 的**安全/语义**违例（逃逸仓库根、访问 `.git/`）→ `422`。git ref 注入属格式违例 → `400`。
- **分页**：`page`（从 1 起）+ `pageSize`（默认 50，上限 200）；响应 `{ items: [], total: number, page: number, pageSize: number }`；排序固定 `seq DESC`（最新在前）

### 端点

| 方法 | 路径 | 请求 | 响应 | 说明 |
| --- | --- | --- | --- | --- |
| GET | `/api/repos?includeArchived=` | `includeArchived=1` 时含软删除 | `Repository[]`（默认仅 `archived=false`） | 列出被监控仓库（**不含** token） |
| POST | `/api/repos` | 见下两种 body | `201 Repository` / `409` | 注册仓库 |
| POST | `/api/repos/scan` | `{ parentPath: string }` | `{ found: {path,name}[], registered: Repository[] }` | 扫描父目录下所有 git 仓库并批量注册 |
| DELETE | `/api/repos/:id` | — | `204` | 取消监控：软删除（置 `archived=true`），停止监控并从默认列表隐藏；历史事件保留 |
| GET | `/api/repos/:id/events` | query：`category? action? from? to?(ISO) q?(filePath 子串) page? pageSize?` | 分页 `Event[]` | 事件流；**已归档仓库仍可查（不 404）**，仅对不存在的 id 返回 404 |
| GET | `/api/events/stream` | SSE | 见 §5.1 | 新事件实时推送 |
| GET | `/api/repos/:id/files?path=` | `path` 相对仓库根 | `FileEntry[]` | 文件树列表（**排除 `.git/`**，见 §7） |
| GET | `/api/repos/:id/file?path=` | — | 内联预览（受限 MIME）/`413`/`422` | 文本/图片/PDF 预览 |
| GET | `/api/repos/:id/file/download?path=` | — | `200 attachment` | 文件下载（无大小限制，仅元数据记录） |
| GET | `/api/repos/:id/file/history?path=&ref=&download=` | `ref`=40 位 commit SHA（zod `^[0-9a-f]{40}$` 校验）；`download=1` 时走 attachment | 文件内容 | git 历史版本，命令为 `git show <sha>:<path>`（path 走 git tree 校验，见 §6.4 / §7） |
| GET | `/api/cloud/repos?platform=` | `platform=github|gitlab` | `{ id,name,url }[]` | 用已存 PAT 列出云端仓库（供勾选） |
| POST | `/api/credentials` | `{ platform, token }` | `201 { id, platform, scopes }` / `409` | 保存云端 PAT（响应**不回显** token） |
| GET | `/api/credentials` | — | `{ id, platform, scopes, createdAt }[]` | 列出凭据元信息（**不含** token） |
| DELETE | `/api/credentials/:id` | — | `204` | 删除凭据 |
| GET | `/api/status` | — | `{ uptime, repos: {id,lastSyncedAt,watcherState}[] }` | 服务状态 |

**POST /api/repos 请求体（判别联合）**：
```ts
// 本地
{ type: "local", path: string /* 绝对路径 */, watchOptions?: {...} }
// 云端
{ type: "github"|"gitlab", remoteUrl: string /* 白名单域名校验 */, credentialId: string }
```
**重复注册**：按规范化后 `path`（local）或 `remoteUrl`（cloud）判重——已存在且 `archived=false` 返回 `409 { error.code: "REPO_ALREADY_EXISTS" }`；已存在但 `archived=true`（曾取消监控）则**恢复监控**（置 `archived=false`、重置 watcher、`lastSyncedAt` 置 null），返回 `200 Repository`（非 201，表示复用既有记录与历史事件）。

### 5.1 SSE（`/api/events/stream`）

- `Content-Type: text/event-stream`；每事件：
  ```
  id: <seq>
  event: repo-event
  data: <Event JSON 单行>
  ```
- 每 15s 发送 `: ping` 心跳注释防代理断连。
- 前端用 `EventSource`，断线自动重连并带 `Last-Event-ID: <seq>`；后端据此补发 `seq > lastId` 的事件（从 SQLite 查），实现断线续传。

### 5.2 前端托管与同源策略（闭环）

- **生产**：backend（Fastify）直接托管 `frontend/dist` 静态资源，前后端**同源**于 `127.0.0.1:6500`，无跨域。
- **开发**：Vite dev server（默认 5173）通过 `server.proxy` 把 `/api` 代理到 `127.0.0.1:6500`，且 **`changeOrigin: true`**。注意：`changeOrigin` 只改写 `Host` 为 `127.0.0.1:6500`，**不改写 `Origin`**——浏览器从 `http://localhost:5173` 发起的请求代理后仍携带 `Origin: http://localhost:5173`。因此**开发模式**（`NODE_ENV=development`）下，后端额外允许 `Origin` 为 `http://localhost:5173` / `http://127.0.0.1:5173`（dev 白名单）；生产模式不开放任何跨域 Origin。
- **绑定**：服务仅绑定 **`127.0.0.1`**（IPv4）；不绑定 `[::1]`，故 Host 白名单不含 IPv6（如需 IPv6 另开任务并显式绑定）。
- **Host 校验**：仅接受 `Host: 127.0.0.1:6500 | localhost:6500`，其余拒绝（防 DNS rebinding）。
- **Origin 校验（与 §7 统一表述）**：带 `Origin` 的"修改类"请求（POST/DELETE）必须是同源（`http://127.0.0.1:6500`/`http://localhost:6500`），或开发模式的 dev 白名单（`http://localhost:5173`/`http://127.0.0.1:5173`）；其余 `Origin` 拒绝 `403`。**只读请求**（GET/SSE）不强制 Origin（浏览器跨域 GET 受 CORS 限制天然读不到响应，SSE 同源策略同理），仅修改类请求强制。
- **无 Origin 请求**：GET/SSE 允许无 Origin（供 CLI/脚本/EventSource 使用）；无 Origin 的修改类请求拒绝。

## 6. 监控与可验收性细则

- **本地 push 的可靠观测**：不能只看 remote-tracking ref 前进（fetch/pull 也会使其前进），且**本地分支 `refs/heads/<branch>` 的 reflog 不会记录 `git push`**。正确数据源是 **remote-tracking ref 的 reflog**：
  - 读取 `git reflog show refs/remotes/origin/<branch>`：本机 `git push` 成功后，该 ref 新增一条动作为 **`update by push`** 的记录；而 `git fetch`/`pull` 产生的记录动作为 `fetch ...: fast-forward`（或 `pull`）。
  - **判定为 push 的充要条件**：`refs/remotes/origin/<branch>` 的 reflog 出现 `update by push` 记录，取该记录的 `fromHash`（旧值）/`toHash`（新值）。**对齐校验用 `git merge-base --is-ancestor <toHash> <localBranch>`**（确认 toHash 是本地分支祖先或即本地 HEAD），而非要求"本地当前 hash == toHash"——后者在 push 后、30s 轮询窗口内又产生新 commit 时会漏报。reflog 记录为 `fetch`/`pull` 动作 → 记为 `fetch` 事件（**不**记 push）。
  - **多次 push 与游标**：每次轮询记录上次已处理的 reflog 位置（以最后一次 push 记录的 `toHash`+时间戳为 checkpoint）；两次轮询间若有多条 `update by push`，逐条生成 push 事件（各自 fromHash/toHash），按 checkpoint 去重不重复上报。
  - **依赖**：要求 reflog 开启（`core.logAllRefUpdates`，非 bare 仓库默认开启；bare 或被关闭时降级为"无法可靠区分，记 fetch 并在界面标注"）。
  - **集成测试**：模拟 fetch（远端新增提交→本地 fetch，reflog 为 fetch）→ 断言不记 push 而记 fetch；模拟本地 push（reflog 出现 `update by push`）→ 断言记 push 且 fromHash/toHash 正确；模拟 push 后又新 commit（本地 HEAD 领先 toHash）→ 断言仍记 push（merge-base 校验通过）。检测时延 ≤ git 轮询周期（30s）+ 事件落盘。无 remote 的纯本地仓库不产生 push 事件（界面标注"无远端"）。
- **rename 关联与去抖**：chokidar 的 `unlink` 后文件内容已不可读，**不能**依赖事后读内容 hash。方案：
  - 维护**文件指纹缓存**（watcher 运行期内存 + 落盘 `~/.repository-control/fp-cache.db`）：对每个被监控文件在事件前记录 `{ path, size, mtimeMs, inode(dev+ino), firstChunkHash }`（`firstChunkHash`=文件头 64KB 的 sha1，仅在文件 ≤50MB 且可读时计算）。
  - `unlink(path)` 时从缓存取该文件的指纹暂存；在 **500ms** 窗口内出现 `add(newPath)` 时：若 **inode 相同**（同卷 rename/move，最可靠）→ 直接判 `rename`；否则若 `size` 相等且 `firstChunkHash` 相等 → 相似度判 1.0 记 `rename`；同目录优先（`dirname(old)==dirname(new)` 时阈值放宽）。
  - 无法关联 → 记独立 `delete` + `add`。
  - 编辑器"原子保存"（临时文件改名覆盖）：识别为 `modify`（200ms 去抖合并同路径重复事件）。
  - 相似度算法与阈值固定为上述规则，保证集成测试可复现（构造同 inode move / 同内容 copy+delete / 真 delete 三类用例断言）。
- **云轮询**：每仓库 5 分钟；用 `ETag`/`If-None-Match`（返回 304 不计变更）+ 每仓库 `lastEventId` checkpoint 去重；GitHub 限流（`X-RateLimit-Remaining` 低）时指数退避（最小 1min，最大 30min）；时间边界以事件 `created_at` 严格大于上次 checkpoint 为准，边界事件按 `id` 去重。
- **>50MB 文件**：预览返回 `413 { error.code: "FILE_TOO_LARGE", limitBytes: 52428800 }`；**下载仍允许**（流式），仅记录元数据事件（sizeBytes）。

## 7. 安全约束

- **路径安全**（files/file/download/history 全端点统一中间件）：
  1. 拒绝绝对路径、反斜杠 `\`、URL 双重编码变体、NUL 字节；
  2. 对 `repoRoot` 与目标路径分别做 `realpath`（解析符号链接），要求目标 realpath 以 repo realpath 为前缀（含分隔符），否则 `422`；
  3. 拒绝路径中含符号链接逃逸（realpath 比较已覆盖）；拒绝 `.git/` 及其子路径（防泄露 remote 凭据、hook 等内部数据）；
  4. `path` 首字符为 `-` 拒绝（防被当作 git/系统选项）。
- **git 注入防护与历史版本取内容**：
  - 取历史内容用 **`git show <sha>:<path>`**（`<sha>` 为 40 位 commit SHA，`<path>` 为 git tree 内相对路径）。
  - **`ref` 校验**：API 仅接受 40 位 commit SHA，zod 直接校验 `^[0-9a-f]{40}$`（与 API 表一致）；不支持传 branch/tag（避免选项注入面）。后端在执行前仍可 `git rev-parse --verify <sha>^{commit}` 复核其存在；所有 git 调用使用 `--end-of-options`（放在 ref 之前），ref/path 均拒绝 `-` 开头。
  - **路径校验区分两类**：工作区文件（files/file/download）走 §7 realpath 校验；**历史版本/已删除文件不在磁盘**，不能 realpath，必须走 **git tree 校验**——用 `git ls-tree -r --name-only <sha>`（或 `git ls-tree <sha> -- <path>`）确认 `path` 是该 tree 中存在的 blob，且 `path` 不含 `..`/绝对路径/`-` 开头/反斜杠/NUL。
  - 调用一律用参数数组（不拼 shell），对象名用 `<sha>:<path>` 形式，path 侧先做 NUL/`:` 注入检查（拒绝含 `:` 或控制字符的路径），并配合 `--` / literal pathspec。
- **预览安全（MIME 白名单）**：仅 `text/*`（代码按纯文本+前端高亮，**不渲染 HTML**）、`image/png|jpeg|gif|webp`（**不含 SVG**，防内嵌脚本）、`application/pdf`。其余一律走下载。响应头：`X-Content-Type-Options: nosniff`；预览加 `Content-Security-Policy: sandbox`；下载用 `Content-Disposition: attachment`。
- **凭据安全**：`~/.repository-control/` 目录 700；`config.json` 原子写入且落盘前 `chmod 600`；token 不出现在任何 API 响应、日志、错误 message、事件 detail；内存中凭据仅 Cloud Poller 持有。
- **SSRF 防护**：云端 `remoteUrl` 仅允许 `github.com` / `gitlab.com`（含 `www.` 变体统一规范化），解析并校验 `owner/repo` 格式；不跟随重定向到非白名单域。
- **本机访问控制**：服务仅绑定 `127.0.0.1`；Host/Origin 校验规则见 §5.2（Host 白名单 `127.0.0.1:6500`/`localhost:6500` 防 DNS rebinding；修改类请求强制同源 Origin 防本机 CSRF）；不设置任何 `Access-Control-Allow-Origin: *`。

## 8. 阶段划分（Phase Plan）

| Phase | 范围 | 产出方 | 可测退出标准（Exit Criteria） | 依赖 |
| --- | --- | --- | --- | --- |
| **0** | 本 spec（领域模型/架构/API/安全/阶段） | opencode→codex | codex 连续 3 PASS | — |
| **1** | 后端骨架 + shared 类型/zod + Event Store（JSONL+SQLite 双写、重建、单写者队列、崩溃恢复）+ chokidar fs 监听 + git 轮询（commit/push via remote-tracking+reflog）+ CLI start/stop/status | pi | 单测+集成测试过：①造临时 git 仓库 add/modify/delete/rename/commit，事件正确落 JSONL+SQLite 且 seq 连续；②删 SQLite 后从 JSONL 重建幂等；③`scripts/test.sh` 绿 | Phase 0 |
| **2** | 后端 REST 全部端点 + SSE（含 Last-Event-ID 补发）+ 文件预览/下载/git history（含 §7 全部安全中间件） | pi | 集成测试：路径穿越/绝对路径/`.git`/`-`开头等**路径安全违例返回 422**；`ref` 格式违例（含注入）**返回 400**；>50MB 预览 413 下载 200；SSE 断线补发；`scripts/test.sh` 绿 | Phase 1 |
| **3** | 前端三页面（Dashboard/RepoDetail(事件流+文件浏览器)/管理页），对接 Phase 2 API，SSE 实时刷新 | codebuddy | 组件测试过；手测：事件实时出现、文件树可浏览、文本/图片/PDF 可预览、下载可用；`scripts/test.sh` 绿 | Phase 2 |
| **4** | 云端集成：PAT 增删查（脱敏）、GitHub/GitLab 仓库勾选、5min 轮询（ETag+checkpoint+退避）、cloud_push/pr 事件入库；前端凭据与勾选 UI | pi + codebuddy | 集成测试（mock GitHub API）：事件正确入库去重、限流退避；token 不出现在任何响应/日志；`scripts/test.sh` 绿 | Phase 3 |
| **5** | 收尾：启动自动开浏览器、README、整体联调 | 全体 | 7 条总体验收标准全过；`scripts/test.sh` 绿 | Phase 4 |

> 每阶段产出独立 spec 文件 `docs/specs/repo-watch-phase-N.md`，先过 codex 审核再开发；后端-only 阶段（1、2）以单测/集成测试为验收依据。

## 9. 总体验收标准（Phase 5 终验）

1. 注册本地 git 仓库后，add/modify/delete/rename 文件，30 秒内事件出现在 JSONL、SQLite 与 Web 事件流（SSE 实时可见）
2. 本地仓库 commit/branch/push（有远端时），git 级事件被记录（push 经 remote-tracking/reflog 判定）
3. 配置 GitHub PAT 并勾选仓库后，5 分钟内云端 push/PR 事件入库
4. Web 界面可浏览任意注册仓库文件树（不含 `.git/`），文本/图片/PDF 可预览，任意文件可下载；git 仓库可查看文件历史版本
5. 所有事件在 `~/.repository-control/events.jsonl` 有对应 JSONL 记录，SQLite 删除后可从 JSONL 完整幂等重建
6. `bash scripts/test.sh` 全绿（脚本自校验通过）
7. >50MB 文件只记录元数据，预览返回 413，下载正常

## 10. 非目标（Out of Scope，MVP 不做）

- 手机 App（二期，仅 API 预留）
- Webhook 接收端点（二期；MVP 仅轮询）
- 多用户/登录鉴权
- 文件内容历史快照（非 git 目录）
- E2E 测试（Playwright，二期）
- Token 系统钥匙串集成（MVP 用 600 权限本地文件）
