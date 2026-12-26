# Repo Watch — Phase 2 Spec：后端 REST API + SSE + 文件预览/下载/历史

> 状态：待 codex 审核（需连续 3 次 PASS 后方可 dispatch pi）
> 依据：Phase 0 总体 spec `docs/specs/repo-watch-phase-0.md`（v5.1）+ Phase 1（已过审）
> 产出方：pi（后端）
> 审核者：codex

---

## 1. 本阶段范围

在 Phase 1（监控引擎 + Event Store + CLI）之上，实现后端 HTTP 层：**Fastify REST API 全部端点 + SSE 实时推送 + 文件预览/下载/git 历史版本**，含 Phase 0 §7 的全部安全中间件。本阶段**不含**前端联调（Phase 3）、不含云端 GitHub/GitLab（Phase 4）。

**前置**：Phase 1 已过审（`shared` 类型/zod、Event Store、watcher、gitPoller、CLI 可用）。`shared/src/event.ts` 已移除 `node:crypto`（`deterministicEventId` 迁至 `backend/src/git/eventId.ts`）。

## 2. 交付物清单（在 Phase 1 backend/ 上新增）

```
backend/src/
├── http/
│   ├── server.ts          # Fastify 实例：127.0.0.1:6500、注册路由、错误处理、静态托管 frontend/dist（生产）
│   ├── security.ts        # 安全中间件：Host 白名单、Origin 校验（§5.2）、路径安全（§7）
│   ├── routes/
│   │   ├── repos.ts       # GET/POST /api/repos、POST /api/repos/scan、DELETE /api/repos/:id（软删）
│   │   ├── events.ts      # GET /api/repos/:id/events（筛选/分页）、GET /api/events/stream（SSE）
│   │   ├── files.ts       # GET files / file / file/download / file/history
│   │   ├── cloud.ts       # GET /api/cloud/repos（本阶段存根）、POST/GET/DELETE /api/credentials（真实 CRUD，见 §3.2）
│   │   └── status.ts      # GET /api/status
│   └── sse.ts             # SSE hub：订阅 EventStore，Last-Event-ID 断线补发
├── services/
│   ├── fileService.ts     # 文件树/预览/下载（路径安全、MIME 白名单、>50MB 规则、排除 .git/）
│   └── gitHistory.ts      # git show <sha>:<path>（ref 40位SHA校验、git tree 路径校验、--end-of-options）
└── cli.ts                 # start 时同时启动 watcher/poller + HTTP server（本阶段起监听 6500）
```

## 3. API 契约（严格按 Phase 0 §5，不得偏离）

### 通用约定
- Base `http://127.0.0.1:6500`；**生产**由 backend 托管 `frontend/dist`（同源，含 SPA 深链回退，见 §4.1）；**开发**经 Vite proxy（`changeOrigin:true`）。
- JSON API 用 `application/json; charset=utf-8`；SSE 用 `text/event-stream`；预览按 §7 MIME 白名单；下载 `application/octet-stream + attachment`。
- 统一错误 `{ "error": { "code", "message", "details?" } }`。
- **流式/二进制端点**（下载/预览/历史）：流开始前出错返回对应状态码 + JSON 错误体；流已开始后出错只能截断连接。**SSE 握手失败**用 HTTP 状态码 + JSON 错误。
- **状态码**（与 Phase 0 §5 一致，**本阶段新增** `415`/`501` 作为对 Phase 0 状态码表的补充：`415` 兼容 Phase 1F 前端 mock 的 `NOT_PREVIEWABLE`；`501` 用于云端存根）：`200/201`（POST 创建）；`204`（DELETE 成功：repos/credentials）；`400` zod 格式校验失败（含 ref 非法、注入）；`403`（Host/Origin 校验失败）；`404`；`409`；`410`；`413`；`415`（不可预览类型，**新增**）；`422`（路径安全违例）；`501`（云端存根，**新增**）；`500`（message 脱敏）。
- **固定错误 code**（前端 `ApiClientError.code` 与之对齐）：
  - `REPO_ALREADY_EXISTS`(409) / `REPO_NOT_FOUND`(404) / `REPO_ARCHIVED`(410) / `PATH_NOT_FOUND`(404，files/history 路径不存在)
  - `FILE_TOO_LARGE`(413，且 `details.limitBytes = 52428800`) / `NOT_PREVIEWABLE`(415)
  - `PATH_NOT_ALLOWED`(422，路径安全违例) / `VALIDATION_FAILED`(400) / `CREDENTIAL_EXISTS`(409) / `CREDENTIAL_NOT_FOUND`(404) / `FORBIDDEN`(403，Host/Origin) / `NOT_IMPLEMENTED`(501，云端存根)
- **分页**：`page`（≥1）+`pageSize`（默认 50，≤200），响应 `{ items, total, page, pageSize }`，固定 `seq DESC`。

### 端点（全部实现）
| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/repos?includeArchived=` | 默认仅 `archived=false` |
| POST | `/api/repos` | local（path realpath）/ cloud（remoteUrl 白名单 + credentialId）；判重：archived=false→409，archived=true→恢复监控返回 200 |
| POST | `/api/repos/scan` | `{ parentPath }` → 扫描子目录 git 仓库批量注册 |
| DELETE | `/api/repos/:id` | 软删除（archived=true），停监控 |
| GET | `/api/repos/:id/events` | 筛选 category/action/from/to/q + 分页；已归档可查（不 404），不存在 id 404 |
| GET | `/api/events/stream` | SSE，见 §3.1 |
| GET | `/api/repos/:id/files?path=` | 文件树（排除 `.git/`）；已归档→410 |
| GET | `/api/repos/:id/file?path=` | 预览（MIME 白名单）；>50MB→413；已归档→410 |
| GET | `/api/repos/:id/file/download?path=` | 下载（attachment，无大小限制）；已归档→410 |
| GET | `/api/repos/:id/file/history?path=&ref=&download=` | `git show <sha>:<path>`；ref 40 位 SHA（zod `^[0-9a-f]{40}$`→400）；path git tree 校验；已归档→410；`download=1` 时 `Content-Disposition: attachment` |
| GET | `/api/cloud/repos?platform=` | 本阶段存根：返回 `501 { error.code: "NOT_IMPLEMENTED", message: "cloud listing lands in Phase 4" }`（真实逻辑 Phase 4） |
| POST | `/api/credentials` | `{ platform, token }`→`201 { id, platform, scopes }`（不回显 token）；重复（同 platform 已存在）→`409 CREDENTIAL_EXISTS` |
| GET | `/api/credentials` | 凭据元信息数组（不含 token） |
| DELETE | `/api/credentials/:id` | `204`；不存在→`404 CREDENTIAL_NOT_FOUND` |
| GET | `/api/status` | `{ uptime, repos: [{ id, lastSyncedAt, watcherState }] }`（与 Phase 0 §5 一致，**不含** port；端口仅在 CLI `repo-watch status` 输出，见 §4.2） |

### 3.2 凭据为真实 CRUD（本阶段落盘）
- `POST/GET/DELETE /api/credentials` 为**真实实现**：CloudCredential 落 `~/.repository-control/config.json`（**600，原子写**：临时文件→fsync→rename）。
- token **绝不**出现在任何响应体、日志、错误 message、事件 detail；内存中仅凭据服务持有。
- `/api/cloud/repos` 与云端轮询为 Phase 4，本阶段 `/api/cloud/repos` 返回上述 501 存根。

### 3.3 POST /api/repos/scan 响应形状
```json
{ "found": [{ "path": "...", "name": "..." }], "registered": [ /* Repository[] */ ] }
```
`parentPath` 安全：必须为存在的绝对路径，`realpath` 规范化后扫描；非绝对/不存在 → `400`。

### 3.1 SSE（`/api/events/stream`）
- `Content-Type: text/event-stream`；事件格式：`id: <seq>` / `event: repo-event` / `data: <Event JSON>`。
- 每 15s 发 `: ping` 心跳。
- 支持 `Last-Event-ID: <seq>`：补发 `seq > lastId` 的事件（从 SQLite 查），实现断线续传；**`Last-Event-ID` 非数字时忽略该头，从当前最新事件开始**（不报错）。
- 无 Origin 的 GET/SSE 允许（只读）；修改类请求强制 Origin。

## 3.4 shared/ API zod schema（Phase 3 契约，必须本阶段交付）
在 `shared/src/` 新增 API 契约 zod schema（与 Phase 1F 前端临时镜像 `frontend/src/types/` 命名**逐一对齐**，Phase 3 直接切换 import 不返工）：
- `RegisterRepositoryBody`（local/cloud 判别联合）、`ScanResult`（`{found, registered}`）
- `StatusResponse`（`{uptime, repos: RepoStatus[]}`）、`RepoStatus`（`{id, lastSyncedAt, watcherState}`，**新增类型**——Phase 1F 镜像中这些字段内联在 status 对象里，本阶段抽出为独立类型以对齐 shared）
- `CloudRepo`（`{id, name, url}`）、`CloudCredentialMeta`（`{id, platform, scopes, createdAt}`）
- `ApiErrorBody`（`{error:{code,message,details?}}`）
- `FileEntry`、`Page<T>`（`{items,total,page,pageSize}`）、`EventQuery`（category/action/from/to/q/page/pageSize）
这些与既有 `Event`/`Repository` 一并从 `@repo-watch/shared` 导出。

## 4. 安全中间件（Phase 0 §7，必须全部实现并有测试）

- **Host 校验**：仅 `127.0.0.1:6500`/`localhost:6500`，其余拒绝（防 DNS rebinding）。
- **Origin 校验**：修改类（POST/DELETE）须同源（`http://127.0.0.1:6500`/`http://localhost:6500`）或 dev 白名单（`http://localhost:5173`/`http://127.0.0.1:5173`，仅 `NODE_ENV=development`）；GET/SSE 不强制。
- **路径安全**（files/file/download 中间件）：拒绝绝对路径、`\`、URL 双重编码、NUL、`-` 开头；`realpath(repoRoot)` 与 `realpath(target)` 前缀包含校验（防符号链接逃逸）；拒绝 `.git/` 及子路径。
- **git history 安全**：`ref` zod `^[0-9a-f]{40}$`；`git rev-parse --verify <sha>^{commit}` 复核；path 走 `git ls-tree` 校验为 tree 内 blob（**不**用 realpath，因历史文件不在磁盘）；参数数组调用 + `--end-of-options`；path 拒 `:`/控制字符。
- **预览 MIME 白名单**：`text/*`（**一律 `text/plain; charset=utf-8`，绝不返回 text/html**）、`image/png|jpeg|gif|webp`（**禁 SVG**）、`application/pdf`；响应 `X-Content-Type-Options: nosniff`；预览加 `Content-Security-Policy: sandbox`；下载 `Content-Disposition: attachment`。
- **凭据安全**：token 只存 `config.json`（600 原子写），绝不入响应/日志/错误 message/事件 detail。
- **SSRF**：云端 `remoteUrl` 仅 `github.com`/`gitlab.com`，解析校验 owner/repo，不跟随非白名单重定向。
- 不设置任何 `Access-Control-Allow-Origin: *`。

## 4.1 生产静态托管与 SPA 回退
- 生产模式（`frontend/dist` 存在）用 `@fastify/static` 托管；**SPA 深链回退**：非 `/api/*` 的 GET（如 `/repos/abc`、`/manage`）返回 `index.html`（防 BrowserRouter 深链刷新 404）。
- `GET files?path=` 对**不存在的目录**返回 `404 { error.code: "PATH_NOT_FOUND" }`。
- `repo-watch status` 输出**含端口**（`port: 6500`，见 §4.2）。

## 4.2 CLI status 端口
- `GET /api/status` **不含** port（保持 Phase 0 §5 契约：`{ uptime, repos[] }`）。
- 端口仅在 **CLI** `repo-watch status` 输出（Phase 0 §4 要求 CLI status 报告端口，含 `port: 6500`、pid、各仓库 lastSyncedAt）。

## 5. 退出标准（Exit Criteria，可测）

1. **REST 集成测试**：repos CRUD + scan + 软删除；注册重复（archived=false）→`409 REPO_ALREADY_EXISTS`、已归档重复→`200` 恢复；scan 返回 `{found, registered}`；events 筛选（category/action/时间/q）+分页（seq DESC）。
2. **SSE 测试**：连接接收事件；`Last-Event-ID` 断线补发；`Last-Event-ID` 非数字→忽略从当前开始（不报错）。
3. **路径安全测试**：`../`、绝对路径、`\`、`%2e%2e`、`-`开头、`.git/`、符号链接逃逸 → 均 `422 PATH_NOT_ALLOWED`。
4. **git history 测试**：合法 sha+path 返回内容且 `download=1` 时 `Content-Disposition: attachment`；ref 非法/非40位/注入 → `400`；path **语法安全但该 sha 的 tree 中无此 blob** → `404`；path 含 `..`/绝对路径/`-`开头/`\`/`:`/控制字符 → `422`。
5. **预览/下载测试**：文本→`text/plain`、图片→对应 image/*、PDF→`application/pdf`、`.html`→`text/plain`（不渲染）；`.svg` 及不在白名单类型→预览 `415 NOT_PREVIEWABLE`（**绝不返回 image/svg+xml**），下载仍 `200`；>50MB 预览→`413 FILE_TOO_LARGE` 且 `details.limitBytes=52428800`、下载→`200`；响应含 `nosniff`/`CSP sandbox`/`attachment`。
6. **Host/Origin 测试**：错误 Host→`403 FORBIDDEN`；跨源 POST→`403`；dev 白名单 Origin（`NODE_ENV=development`）放行；GET/SSE 无 Origin 放行。
7. **凭据测试**：POST 存凭据→`201`（响应无 token）、重复→`409`；GET 列表无 token；DELETE→`204`、不存在→`404`；`config.json` 为 `600` 且 token 不落任何日志/响应/事件。
8. **软删除语义**：归档仓库 events 可查（不 404）、文件端点 `410 REPO_ARCHIVED`、不存在 id `404 REPO_NOT_FOUND`。
9. **生产托管与 files 边界**：`frontend/dist` 存在时深链 `/repos/abc` 返回 `index.html`；`GET files?path=` 对不存在目录返回 `404 PATH_NOT_FOUND`；`repo-watch status` 输出含 `port`。
10. `bash scripts/test.sh` 全绿（含本阶段新增的 HTTP 集成测试），脚本自校验通过。

## 6. 非本阶段范围（禁止）

- 前端真实联调（Phase 3）
- `/api/cloud/*` 本阶段为 501 存根；真实云端 GitHub/GitLab 轮询/事件（Phase 4）。注意：`/api/credentials` 本阶段为**真实 CRUD**（见 §3.2），非存根。
- E2E 测试

## 7. 给 pi 的实现提示

- 复用 Phase 1 的 `EventStore`、`registry`、`watcher`、`gitPoller`；HTTP server 与 watcher 同进程（`repo-watch start` 同时启动两者）。
- Fastify 用 `fastify.listen({ host: '127.0.0.1', port: 6500 })`；静态托管用 `@fastify/static`（生产存在 `frontend/dist` 时）。
- 端口 6500 冲突：监听失败时报错退出并提示 `repo-watch status`。
- 所有 git/文件操作用参数数组，禁止字符串拼接进 shell。
