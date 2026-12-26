# Repo Watch — Phase 3 Spec：前端联调（接真实后端 API + SSE）

> 状态：待 codex 审核（需连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 0 v5.1 + Phase 1F（前端骨架已过审）+ Phase 2（后端 API 已过审）
> 产出方：codebuddy（前端）
> 审核者：codex
> 前置：Phase 2 后端 REST API + SSE 已过审并可运行（`repo-watch start` 监听 127.0.0.1:6500）

---

## 1. 本阶段范围

把 Phase 1F 的前端骨架从 **mock 数据切换为真实后端 API + SSE**，完成三页面（Dashboard / RepoDetail / ReposManage）的真实联调。本阶段**不含**云端 GitHub/GitLab 交互 UI 的真实逻辑（Phase 4，云端仓库勾选/凭据 UI 真实化），不含 E2E。

**核心切换**：mock → 真实 `127.0.0.1:6500` API；假 SSE → 真实 `EventSource`；`frontend/src/types/` TEMP-MIRROR → `import from "@repo-watch/shared"`（**硬性检查项**）。

## 2. 交付物（在 Phase 1F frontend/ 上修改）

```
frontend/src/
├── types/index.ts         # 删除 TEMP-MIRROR，改为 re-export @repo-watch/shared 的类型
├── api/
│   ├── client.ts          # 保留依赖注入 transport；生产/开发注入真实 fetch transport
│   ├── endpoints.ts       # 各端点函数：listRepos/register/scan/deleteRepo/getEvents/getFiles/getFile/downloadFile/getHistory/getStatus/saveCredential/listCredentials/deleteCredential/listCloudRepos
│   ├── sse.ts             # 原生 EventSource 自动重连（浏览器自动带 Last-Event-ID）
│   └── errors.ts          # ApiClientError（含 .code，与后端固定错误 code 对齐）
├── hooks/
│   ├── useRepos.ts / useEvents.ts / useFiles.ts / useStatus.ts   # 普通 React hooks（零新依赖，见 §3.2）
│   └── useEventStream.ts  # SSE hook：原生 EventSource 自动重连 + seq 去重（见 §4.2）
└── pages/ + components/   # 复用 Phase 1F，数据层从 mock 切到 hooks
```

## 3. 硬性检查项（Phase 1F 遗留，必须完成）

1. **类型切换（仅 `import type`，见 §3.1 约束）**：`frontend/src/types/index.ts` 删除 TEMP-MIRROR，改为 re-export `@repo-watch/shared` 的**类型**。`frontend/package.json` 声明 `"@repo-watch/shared": "*"`。
2. **无残留 mock**：删除 `frontend/src/mock/` 目录，构建产物与运行时不得再引用 mock 数据。**注意**：Phase 1F 现有 8 个前端测试 import `src/mock/*`，必须全部迁移为注入 fake transport / stub fetch（§3.2）后删除 mock 目录。

### 3.1 类型切换的可达性约束（codex 实测，必须遵守）

**(a) shared 实际导出（以 `shared/src/` 为准）**：
- 类型：`Event`、`EventDetail`、`FileAction`、`GitAction`、`CloudAction`、`NewEvent`、`EventFilter`、`Page<T>`、`Repository`、`WatchOptions`、`RegisterLocalRepository`、`FileEntry`、`RegisterRepositoryBody`、`ScanResult`、`RepoStatus`、`StatusResponse`、`CloudRepo`、`CloudCredentialMeta`、`ApiErrorBody`、`EventQuery`。
- 运行时 schema（`const`）：`EventSchema`、`EventDetailSchema`、`FileActionSchema`、`GitActionSchema`、`CloudActionSchema`、`EventCategorySchema`、`EventSourceSchema`、`EventFilterSchema`、`RepositorySchema`、`WatchOptionsSchema`、`FileEntrySchema`、`RegisterRepositoryBodySchema`、`ScanResultSchema`、`RepoStatusSchema`、`StatusResponseSchema`、`CloudRepoSchema`、`CloudCredentialMetaSchema`、`ApiErrorBodySchema`、`EventQuerySchema`（**本阶段前端只用类型，不 import 这些运行时值**，见 §3.1-b）。
- **没有** `EventCategory`/`EventAction`/`EventSource` 类型别名（只有对应 `*Schema` const）。

→ 前端 `frontend/src/types/index.ts` 如下（`export type *` 仅导出类型，值导出会把 CJS shared 拉进构建，见 §3.1-b；`Event` 必须显式 `import type`，否则 `export type *` 不引入本地作用域、会落到 DOM 全局 `Event`）：
```ts
import type { Event } from '@repo-watch/shared';
export type * from '@repo-watch/shared';
export type EventCategory = Event['category'];
export type EventAction   = Event['action'];
export type EventSource   = Event['source'];
```
页面/组件/hooks 统一从 `../types` 引类型。**codebuddy 不得改 `shared/`。**

**(b) shared 的 dist 是 CommonJS，Vite(ESM) 无法 import 其运行时值**（实测 `import { PREVIEW_LIMIT_BYTES, EventSchema } from '@repo-watch/shared'` → `vite build` 失败）。
→ **本阶段前端只做 `import type`**（纯类型，不产生运行时代码，规避 CJS/ESM 问题）。**运行时值**（`PREVIEW_LIMIT_BYTES` 等）留在前端 `frontend/src/constants.ts` 自行定义，**不做** zod 运行时校验（或手写轻量校验）。**不得**在 Phase 3 import shared 的运行时值/zod schema。
- `CloudCredential`（含 token）类型不进前端（前端只用 `CloudCredentialMeta`，不含 token）。
- **typecheck 前置**：shared 需先 build（`npm run build -w @repo-watch/shared`）；`scripts/test.sh` 先跑 backend 会连带 build shared，CI 顺序 OK；本地单独 `cd frontend && npm run typecheck` 前需保证 shared 已 build。

### 3.2 依赖策略（零新依赖，与 Phase 1F 一致）
- **不引入** `@tanstack/react-query`、`msw` 等新依赖。数据获取用**普通 React hooks + 依赖注入 transport**（Phase 1F 既有模式）。
- 单测用**注入 fake transport / stub fetch**（不启真实 server、不占端口），与 Phase 1F 测试模式一致。

## 4. 联调要点

### 4.1 API 接入
- `client.ts` 默认注入真实 `fetch` transport；开发经 Vite proxy（`/api` → `127.0.0.1:6500`，`changeOrigin:true`），生产同源。
- `endpoints.ts` 每函数映射 Phase 0 §5 端点；返回类型用 shared **类型**（`import type`，不做 zod 运行时校验，见 §3.1-b）。
- **错误处理**：统一抛 `ApiClientError`（含 `.code`），按后端固定 code 处理：`REPO_ALREADY_EXISTS`→表单提示"已监控"、`FILE_TOO_LARGE`→读 `details.limitBytes` 显示"超过 50MB 仅可下载"、`NOT_PREVIEWABLE`→显示"该类型不可预览，可下载"、`REPO_ARCHIVED`→"已取消监控"、`PATH_NOT_FOUND`/`PATH_NOT_ALLOWED`→"路径无效"、`CREDENTIAL_EXISTS`(409)→"该平台凭据已存在"、`VALIDATION_FAILED`(400)→"输入格式有误"、`REPO_NOT_FOUND`(404)→"仓库不存在"、`FORBIDDEN`(403)→"请求被拒绝"。

### 4.2 SSE 实时事件（原生 EventSource + seq 去重 + 筛选）
- **约束**：原生 `EventSource` **不能设请求头**；`Last-Event-ID` 只在浏览器内置自动重连时由浏览器发送。后端只读 `Last-Event-ID` 头，不支持 query 参数。
- **实现**：用原生 `new EventSource('/api/events/stream')`，**出错时不要 close/recreate**（交给浏览器自动重连，浏览器会自动带 `Last-Event-ID`）。hook 记录 `lastSeq`（最后收到的事件 seq）。
- **去重**：到达事件若 `seq <= lastSeq` 丢弃（重连补发的重复）；否则更新 `lastSeq` 并处理。**不得**为手动重连改后端。
- **新事件插入**（Phase 1F 遗留项）：仅当**匹配当前事件流筛选条件**（category/action/时间范围/filePath 子串）才插入列表顶部；否则只更新"有新事件"提示/计数。仅在第一页时插入。
- Dashboard 全局时间线：见 §4.3。

### 4.3 Dashboard 全局事件（Phase 1F 遗留项）
- Phase 0 无全局事件端点。沿用 Phase 1F 策略：对每个活跃仓库取 `pageSize=5` 的事件，前端按 `timestamp` 合并排序为全局时间线。**若后端在 Phase 2/4 提供全局端点则切换**；本阶段先按"每仓库 5 条合并"实现并在代码注释标注。

### 4.4 文件浏览/预览/下载/历史
- FileTree 调 `GET /api/repos/:id/files?path=`（后端已排除 `.git/`）。
- FilePreview 按 MIME：文本（等宽+高亮，**以 text/plain 渲染，不渲染 HTML**）、图片（png/jpeg/gif/webp，**不渲染 svg**）、PDF（浏览器内建）；`NOT_PREVIEWABLE`/`>50MB`→"仅可下载"。
- 下载：`GET .../file/download`（attachment）。
- git 仓库显示"历史"入口：输入 commit SHA（前端先按 `^[0-9a-f]{40}$` 校验）查 `GET .../file/history?path=&ref=`，展示内容；`download=1` 可下载历史版本。

### 4.5 ReposManage
- 本地：输入绝对路径注册；「扫描父目录」调 `POST /api/repos/scan`，展示 `found`/`registered`。
- 云端：选 platform + 输入 token（`type=password`、不落 localStorage、不打日志），本阶段调真实 `POST /api/credentials`（Phase 2 已实现真实 CRUD）；**云端仓库勾选列表**调 `GET /api/cloud/repos` —— 该端点 Phase 2 为 `501 NOT_IMPLEMENTED`（Phase 4 才实现），本阶段 UI 显示"云端集成在 Phase 4 提供"，不报错。
- 列表：区分活跃/已归档（`includeArchived=1`），支持删除（软删除）。

## 5. 退出标准（Exit Criteria，可测）

1. **类型切换**：`frontend/src/types/index.ts` 无 TEMP-MIRROR，含 `import type { Event }` + `export type * from '@repo-watch/shared'` 并按 §3.1-a 派生 `EventCategory/EventAction/EventSource` 别名（不得落到 DOM 全局 `Event`）；`package.json` 含 `"@repo-watch/shared": "*"`；全项目经 `import type` 从 shared（经 `../types`）引类型、**不 import shared 运行时值**；`typecheck` 通过（前置：shared 已 build）。
2. **真实 API 集成测试**（vitest + 注入 fake transport / stub fetch，**不引 msw、不起真实 server**，见 §3.2）：repos 列表/注册/扫描/软删除、events 筛选分页、status 合并为 `RepoSummary`；错误码按 §4.1 映射。
3. **SSE 测试**：用 stub `EventSource` 验证——hook 记录 `lastSeq`、`seq <= lastSeq` 的重复事件不重复插入、新事件**按当前筛选**插入（匹配才插入，否则仅计数）。（jsdom 不发真实 `Last-Event-ID` 头，故不验证请求头，只验证记录/去重/筛选行为，见 §4.2。）
4. **文件浏览器测试**：树渲染、文本/图片/PDF 预览、`NOT_PREVIEWABLE` 与 `FILE_TOO_LARGE`（读 `details.limitBytes`）显示"仅可下载"、下载链接触发。
5. **git 历史测试**：40 位 SHA 校验、history 内容展示、非法 ref 报错。
6. **凭据 UI 测试**：token `type=password`、不写 localStorage、调用 `POST /api/credentials`；`/api/cloud/repos` 501 时显示 Phase 4 提示。
7. **构建**：`npm run build` / `typecheck` / `lint` 全过；`bash scripts/test.sh` 全绿（脚本自校验通过）。
8. **手工联调**：`repo-watch start` 起后端，前端三页面真实数据可用，事件 SSE 实时刷新。

## 6. 非本阶段范围（禁止）

- 云端 GitHub/GitLab 真实勾选/事件展示（Phase 4）——`/api/cloud/repos` 本阶段 501，UI 仅提示
- 后端任何改动（属 pi）
- 手机端、E2E

## 7. 协调点

- 后端 API 已定型（Phase 2 过审）；若发现契约问题，报 opencode 协调，必要时回 codex，**codebuddy 不得改 backend/**。
- `Dashboard` 全局时间线、`/api/cloud/repos` 501 提示按 §4.3/§4.5 处理，与 Phase 4 衔接。
