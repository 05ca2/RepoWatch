# Repo Watch — Phase 7 Spec v3：Webhook 接收端点（GitHub/GitLab 实时事件）

> 状态：v3（已吸收 codex 第 1、2 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：Phase 0 v5.1 + Phase 4（云端轮询已过审，cloudPoller 映射需修复）
> 产出方：pi（后端，轨道 A）+ codebuddy（前端，轨道 B）——并行
> 审核者：codex
> v2 变更：webhook 路由豁免 Host/Origin + 隧道路径白名单（B1）；GitLab/GitHub 载荷字段按官方文档/实测重写（B2/B3）；去重 identity 带 ref 防删分支碰撞（B4）；raw body 实现与验签细节（B5/B6）；前后端契约定死（B7）；仓库匹配/归档语义（B8）；快速响应兜底（B9）；AGENTS.md 已补记授权（B10）。
> v3 变更：commitCount 轮询端定 0（push_id 是事件标识非提交数）；pr/issue identity 归一 opened/closed 与来源无关（合并 PR 两路只落 1 条）；补 §3.2b GitLab 端点契约 + X-GitHub-Event/X-Gitlab-Event 分派头 + 失败码表；GitLab 轮询端不需仓库匹配（repoId 已知）；GitHub IssuesEvent payload 完整不降级。

---

## 1. 背景与目标

MVP 云端事件靠 5 分钟轮询（Phase 4）。本阶段新增 **Webhook 接收端点**：GitHub/GitLab 推送事件实时到达，秒级入库。**同时修复 Phase 4 轮询端映射字段错误**（见 §3.4/B3）。

**部署前提（必须写明）**：Webhook 需要公网可达 URL。本服务仍只绑定 `127.0.0.1`；用户自备隧道/反向代理（ngrok/cloudflared/nginx）转发到 `127.0.0.1:6500`。**公网隧道必须只暴露 `/api/webhooks/github`、`/api/webhooks/gitlab` 两个路径（路径白名单）**，否则一旦反代把 Host 改写成 127.0.0.1:6500，其余本地 API（文件浏览、事件流等）会对公网开放。

## 2. 交付物

### 轨道 A（pi，backend/）
```
backend/src/
├── cloud/normalize.ts      # 轮询载荷与 webhook 载荷 → 统一中间结构 CloudEventInput（见 §3.3）
├── cloud/mapping.ts        # 共享映射：CloudEventInput → Event（detail + 语义去重 id）
├── cloud/webhook.ts        # webhook 处理器：验签、归一化、映射、入队
├── cloud/webhookSecret.ts  # 密钥：config.json（600），生成/读取/轮换（统一一把 webhookSecret）
├── http/server.ts          # 路由 POST /api/webhooks/github、POST /api/webhooks/gitlab（独立插件作用域，见 §3.5）；GET /api/webhook/config、POST /api/webhook/secret/rotate
├── http/security.ts        # hostOriginGuard 增加 webhook 路径豁免（§3.1）
├── config.ts               # 配置增加 webhookSecret
└── test/webhook.test.ts    # 验签/映射/去重/豁免/仓库匹配/快速响应
```

### 轨道 B（codebuddy，frontend/）
```
frontend/src/pages/ReposManage.tsx   # Webhook 区：密钥生成/复制/轮换 + URL 展示 + 隧道提示
frontend/src/api/endpoints.ts        # getWebhookConfig / rotateWebhookSecret
frontend/test/...                    # 密钥 UI 测试（并行轨：只用 mock，不调真实后端）
```

## 3. 后端契约（轨道 A）

### 3.1 Host/Origin 豁免（对 Phase 0 §5.2 的显式修订）
- 现状：`hostOriginGuard`（security.ts:41-49）是全局 onRequest 钩子，Host 必须 127.0.0.1:6500/localhost:6500，POST 无 Origin → 403。webhook 请求 Host 是隧道域名且无 Origin → 必被 403。
- **修订**：**仅 `POST /api/webhooks/github`、`POST /api/webhooks/gitlab` 两条路由豁免 Host/Origin 校验**，信任来源 = 签名（浏览器无法伪造合法 HMAC，CSRF 无意义）。**其余全部路由的 Host/Origin 规则不变**（Host 白名单继续保护剩余 API）。
- **回归测试**：无 Origin + 正确签名 → 200；无 Origin + 错签名 → 401（不是 403）；非 webhook 路由无 Origin → 仍 403。

### 3.2 POST /api/webhooks/github
- **事件分派**：读 **`X-GitHub-Event`** 头（`ping`/`push`/`pull_request`/`issues`；其余值 → 200 忽略）。
- **验签**：`X-Hub-Signature-256` = `sha256=<hex HMAC>`，对 **raw body（JSON 解析前）** HMAC-SHA256；先校验 `sha256=` 前缀，再比长度、再 `timingSafeEqual`（长度不等直接 401，不调 timingSafeEqual 以免抛异常）；缺头/错签名 → `401`。
- **事件映射**（payload 字段为 webhook 真实结构，见 §3.3）：
  - `ping` → 200 不入库
  - `push` → `cloud_push`（afterHash = `payload.after`、commitCount = `payload.commits.length`、pusher = `payload.sender.login`、ref = `payload.ref`）
  - `pull_request`（action opened / closed+merged=true / closed+merged≠true）→ `pr_open`/`pr_merge`/`pr_close`
  - `issues`（opened/closed）→ `issue_open`/`issue_close`
- **仓库归属**：`payload.repository.full_name` 匹配已注册 cloudId（大小写不敏感、type=github）；未匹配或 archived → 200 不入库。
- **timestamp**：接收时刻 `new Date().toISOString()`（webhook 无 created_at）。

### 3.2b POST /api/webhooks/gitlab
- **事件分派**：读 **`X-Gitlab-Event`** 头（`Push Hook` / `Merge Request Hook` / `Issue Hook`；缺头时退化读 `object_kind`：`push`/`merge_request`/`issue`）；其余 → 200 忽略。
- **验签**：`X-Gitlab-Token` 头 == 配置密钥（先比长度再 `timingSafeEqual`）；缺头/不等 → `401`。
- **事件映射**（payload 字段见 §3.3 表）：Push Hook → `cloud_push`（顶层 ref/before/after/total_commits_count）；MR Hook → `pr_*`（`object_attributes.{iid,title,url,action}` open/close/merge）；Issue Hook → `issue_*`。
- **仓库归属**：`project.path_with_namespace` 匹配已注册 cloudId（大小写不敏感、type=gitlab）；未匹配或 archived → 200 不入库。
- **timestamp**：接收时刻。

### 3.2c webhook 失败码表（契约正文）
| 情形 | 状态码 |
| --- | --- |
| 未配置密钥（secret 未设置） | 403 |
| Content-Type 非 `application/json`（含 charset 允许） | 400（无 parser 命中时为 415） |
| 验签失败 / 缺签名头 / 缺 token | 401 |
| bodyLimit 超过 1MB | 413 |
| 未匹配仓库 / archived 仓库 / ping / 未知事件 | 200（不入库） |

### 3.3 统一中间结构 + 两端载荷归一化（关键）
**CloudEventInput（中间结构）**：`{ platform, repoFullName, kind: "push"|"pr"|"issue", action?: "opened"|"closed"|"merged", number?, ref?, beforeHash?, afterHash?, commitCount?, pusher?, title?, author?, url? }`。`mapping.ts` 只吃 CloudEventInput，产出 `Event`（detail）+ 语义去重 id（§3.4）。

**GitHub 两端字段来源（已实测）**：

| 字段 | Events API（轮询） | Webhook |
| --- | --- | --- |
| push afterHash | `payload.head`（**无 after**） | `payload.after` |
| push commitCount | **0（Events API 无 size/commits 可用，未知记 0，不编造；`push_id` 是事件标识不是提交数，禁用）** | `payload.commits.length` |
| push ref | `payload.ref` | `payload.ref` |
| pusher | `actor.login` | `sender.login` |
| PR number | `payload.pull_request.number` | `payload.pull_request.number` |
| PR title/author/url/merged | **轮询端无** → 降级：`title=''`、`author=actor.login`、`url` 构造 `https://github.com/<full_name>/pull/<number>`、`merged` 未知 → closed 一律按 `pr_close`（保守，注释说明） | `payload.pull_request.title/.user.login/.html_url/.merged` |
| issue（**无降级，Events API 的 IssuesEvent payload 完整**） | `payload.issue.title/.user.login/.html_url`（直接用，不构造、不置空） | `payload.issue.title/.user.login/.html_url` |
| timestamp | 轮询事件 created_at（Phase 4 原样） | 接收时刻 |

**GitLab 两端字段来源（按官方文档）**：

| 字段 | Events API（轮询，Phase 4 原字段） | Webhook |
| --- | --- | --- |
| push ref/before/after | `push_data.ref/commit_from/commit_to`（可 null） | 顶层 `ref`/`before`/`after` |
| push commitCount | `push_data.commit_count ?? 0` | `total_commits_count` |
| pusher | `author_username` | `user_username` |
| MR/issue number | `target_iid` | `object_attributes.iid` |
| MR/issue title | `target_title` | `object_attributes.title` |
| MR/issue url | 构造（Phase 4 原规则） | `object_attributes.url` |
| MR/issue action | `action_name`（opened/closed/merged，联合 target_type） | `object_attributes.action`（open/close/merge） |
| 事件类别 | `target_type`（"Issue"/"MergeRequest"） | `object_kind`（"issue"/"merge_request"） |
| 仓库 | 轮询端**不需要匹配**（repoId 已知，按 repo 实例轮询） | `project.path_with_namespace` 匹配 cloudId（大小写不敏感、type=gitlab） |

> 注意：轮询端 `payload.head`（GitHub push afterHash）当前实现读的是 `payload.after`（恒 ''）→ 本阶段**一并修复** cloudPoller 并同步其测试。

### 3.4 语义去重 id（轮询与 webhook 共用，互不重复）
- `dedupId(platform, repoId, kind, identity) = deterministicEventId('cloud', "<platform>:<repoId>:<kind>:<identity>")`
- **identity 定死（与来源无关，防两路重复）**：
  - push：`push:<ref>:<afterHash>`（**带 ref**，防删分支 after=全0 碰撞；两边 ref 均为 `refs/heads/xxx`，轮询侧同步改为该规则）
  - pr：`pr:<number>:<opened|closed>`（**closed 同时覆盖 pr_merge/pr_close**——轮询端无法区分 merged，若用 `pr_merge`/`pr_close` 两路会各落 1 条；归一为 opened/closed 后合并 PR 先 webhook 后轮询也只落 1 条）
  - issue：`issue:<number>:<opened|closed>`
- **已知去重语义（写死接受）**：PR `close→reopen→再 close` 会被去重（同 number 同 closed）；删分支 push 不与其他 push 碰撞。
- cloudPoller 改为调用本函数；同一事件无论先轮询还是先 webhook 都只落 1 条（EventStore id 幂等）。

### 3.5 raw body 与解析（实现写死）
- webhook 两条路由放**独立 Fastify 插件作用域**，作用域内 `addContentTypeParser('application/json', { parseAs: 'buffer' })`（或作用域 preParsing 存 Buffer）；对 Buffer 验签通过后再 `JSON.parse`。
- 其余路由保持默认 parser（回归：非法 JSON → `400 VALIDATION_FAILED`）。
- 允许 `Content-Type: application/json; charset=utf-8`；`bodyLimit` 1MB 对超大 push 返回 `413`（**接受该行为**，文档写明）。

### 3.6 密钥管理与前后端契约（定死，无"可选"）
- 统一一把 `webhookSecret`（两平台共用），存 `config.json`（600，原子写）。
- `GET /api/webhook/config` → **定死 JSON**：`{ secretConfigured: boolean, githubUrl: "http://127.0.0.1:6500/api/webhooks/github", gitlabUrl: "http://127.0.0.1:6500/api/webhooks/gitlab", tunnelHint: string }`（**不回显密钥**）。
- `POST /api/webhook/secret/rotate` → `{ secret: string }`（**仅此一次返回明文**）；**轮换后旧密钥立即失效**，用户需到 GitHub/GitLab 重填（前端文案提示）。**删除"409 可选"**——不做限频（本地单用户工具）。
- 共享类型放 `shared/src/api.ts`（pi 改 shared，本阶段允许，随 spec 一并过审）；前端从 `@repo-watch/shared` 引类型。
- **并行轨**：codebuddy 只写 UI + mock，不调未实现的后端真实端点（AGENTS.md 并行轨道要求）。

### 3.7 仓库匹配 / 归档 / 快速响应
- 匹配：GitHub `payload.repository.full_name`、GitLab `project.path_with_namespace` ↔ registry cloudId，`type` 相符、大小写不敏感；未匹配或 archived → 200 不入库。
- **快速响应**：验签 + 归一化 + 映射 + 入队（EventStore 单写者队列）后立即 200；`append(...)` **不 await，必须 `.catch()` 兜底**（防未处理 rejection 崩进程），落盘失败只记日志（**不含 payload/密钥**）。**200 口径** = "验签通过 + 已入队"；"200ms 内返回"口径 = 从请求到回复的首字节时间，测试用 mock 时钟/假 EventStore 队列断言。

## 4. 前端（轨道 B）

- 仓库管理页「Webhook」区：
  - 显示 `githubUrl` / `gitlabUrl`（复制按钮）+ `tunnelHint`（"需公网可达，隧道只暴露 /api/webhooks/* 两个路径"）
  - 密钥：未配置 → 「生成密钥」→ rotate → **一次性展示明文**（复制）；已配置 → 「轮换密钥」（提示旧密钥立即失效）
  - token/密钥安全 UI 沿用：不落 localStorage、不打日志

## 5. 安全约束

- 服务仍只绑定 `127.0.0.1`；仅 webhook 两路由豁免 Host/Origin（§3.1），其余路由规则不变。
- 验签是唯一信任来源；密钥只存 config.json（600），不入日志/事件 detail/响应（rotate 那一次除外）。
- raw body 与 JSON 解析分离；`timingSafeEqual` 先比长度防异常。
- 未匹配/archived 仓库事件 200 不入库。

## 6. 退出标准（可测）

1. **验签与豁免**：GitHub 正确签名 → 200 入库；错签名/缺头 → 401 不入库；GitLab token 同；未配置密钥 → 403；**无 Origin + 正确签名 → 200；无 Origin + 错签名 → 401；非 webhook 路由无 Origin → 403**。
2. **事件映射（两端）**：mock GitHub webhook push/PR/issue + GitLab Push/MR/Issue Hook → 正确 cloud_push/pr_*/issue_*，detail 过 zod；`ping`/未知事件 → 200 不入库；**轮询端与 webhook 端字段来源分别断言**（§3.3 表）；**注明：轮询端 PR 的 title 允许空串、url 为构造值**（验收断言不得要求轮询端 title 非空）。
3. **去重**：同一 push 先 webhook 后 poller（或反之）→ 只 1 条；**合并 PR 先 webhook 后 poller（及反之）→ 只 1 条**（identity 归一 opened/closed）；删分支 push（after=全0）两条不同 ref 不碰撞；PR close→reopen→close 被去重（文档已知）；cloudPoller 既有测试同步通过。
4. **轮询端修复**：Events API PushEvent 用 `payload.head` 作 afterHash、**commitCount=0（未知，不编造）**；PullRequestEvent 降级 url 构造可过 `z.string().url()`（不再 zod 抛错）；IssuesEvent 用 payload.issue 真实字段（title/user/html_url）。
5. **快速响应**：webhook 处理 200ms 内返回 200；append 失败（mock 抛错）→ 记日志不崩进程。
6. **密钥**：rotate 一次性返回明文、之后 GET 不回显；轮换后旧密钥验签失败（401）；config.json 600；前端不落 localStorage/不打日志。
7. **仓库匹配/归档**：full_name/path_with_namespace 匹配 cloudId（大小写不敏感）；archived/未匹配 → 200 不入库。
8. **前端**：密钥生成/轮换/复制、两 URL 展示、隧道提示、旧密钥失效提示（组件测试，mock）。
9. `bash scripts/test.sh` 全绿（脚本自校验通过）；不改 `scripts/test.sh`；shared/backend 改动含测试；前端不删既有测试。

## 7. 非本阶段范围（禁止）

- 公网暴露/隧道实现（用户自备）
- 手机 App（Phase 8）、E2E/钥匙串（Phase 9）
- 修改 `scripts/test.sh`

## 8. 协调点

- 双轨并行：pi 后端（端点/验签/归一化/映射）+ codebuddy 前端（密钥 UI）；契约交汇点 `GET /api/webhook/config`、`POST /api/webhook/secret/rotate`（shared 类型）。
- 各轨完成后发 `[DEV-DONE]` 给 codex 独立 3 连 PASS；双轨过审后 opencode 统一跑 `bash scripts/test.sh` 验收。
