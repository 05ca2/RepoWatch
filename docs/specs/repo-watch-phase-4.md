# Repo Watch — Phase 4 Spec v4：云端集成（GitHub/GitLab 真实接入）

> 状态：v4（已吸收 codex 第 1–3 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy 并行）
> 依据：Phase 0 v5.1 + Phase 2（credentials 真实 CRUD + cloud repos 501 存根）+ Phase 3（前端联调已过审）
> 产出方：pi（后端，轨道 A）+ codebuddy（前端，轨道 B）——并行
> 审核者：codex
> v2 变更：cloudId 语义定死（owner/repo，不改 shared）、状态码/错误码补充声明、GitLab 增量游标纠正（`after` 是日期不是 id）、daemon 集成补齐、事件映射精确化（GitHub merged 判定 / GitLab push null 填充）、undici→内置 fetch 零新依赖、上游端点与注入缝写全、退出标准补 2 条。
> v3 变更：GitLab 事件映射按 Events API 实际响应重写（target_iid/target_title/author_username/push_data、url 构造、target_type+action_name 联合映射）；deterministicEventId 两参写法；事件 id 数值比较；列表接口参数补齐；补回 §3.3a 限流退避规则（v2 重写时丢失）。
> v4 变更：CloudState 补 backoffAttempt；§3.7 补 403 阈值分层说明；退避单位换算写清；304 语义写清。

---

## 1. 本阶段范围

把云端监控从存根变为真实实现：
- **后端（pi）**：真实 `GET /api/cloud/repos`（用已存 PAT 列出 GitHub/GitLab 仓库，翻完所有页）+ 云端仓库注册 + **cloudPoller**（每仓库 5 分钟，ETag + event id checkpoint 去重 + 限流退避）+ 云端事件入库。
- **前端（codebuddy）**：ReposManage 云端勾选 UI 真实化 + cloud 事件渲染 + SyncStatus。

**并行**：两轨道经 Phase 0 契约 + shared 类型交汇；前端不依赖后端实现细节，可用 stub 先行。

## 2. 交付物（按仓库现状列全，以实际文件为准）

### 轨道 A（pi，backend/）
```
backend/src/
├── cloud/
│   ├── github.ts        # GitHub REST v3 客户端：list repos、list events、rate-limit 解析
│   ├── gitlab.ts        # GitLab API v4 客户端：list projects、list events
│   ├── cloudPoller.ts   # 每仓库 5min 轮询；ETag + event-id checkpoint；退避；事件→Event 映射
│   └── cloudClient.ts   # 可注入 FetchLike 的 HTTP 底座（零新依赖，见 §3.5）
├── http/server.ts       # 【必改】501 存根为内联路由（server.ts 内），改为真实 GET /api/cloud/repos
├── daemon.ts            # 【必改】startRepository 目前 type!=='local' 即 return（daemon.ts:55），需支持云仓库启动/停止 CloudPoller
├── registry.ts          # 云端注册（remoteUrl 白名单 + cloudId=owner/repo 记录）
├── credentials.ts       # 增加只读 token 访问器 getTokenForPlatform（仅内存，见 §3.6）
└── store/               # 复用 repo_state 存 CloudState（见 §3.4）
```
注：backend 无 routes/ 目录，Phase 2 的 REST 为 server.ts 内联实现；cloud 路由同样内联在 server.ts。

### 轨道 B（codebuddy，frontend/）
```
frontend/src/
├── pages/ReposManage.tsx      # 云端勾选 UI 真实化（移除 501 分支）；真实列表/错误路径
├── api/endpoints.ts           # listCloudRepos 真实化
├── api/errors.ts              # 补 ERROR_MESSAGES/STATUS_CODE_FALLBACK 条目（见 §4.2）
├── components/EventItem.tsx   # cloud 事件渲染
└── components/SyncStatus.tsx  # lastSyncedAt / watcherState
```
**前端既有测试迁移**：`reposManage.test.tsx`（501 断言）、`api.test.ts`（NOT_IMPLEMENTED 断言）、`fakeTransport.ts` 均需改为真实列表/错误路径用例；`errors.ts` 的 `NOT_IMPLEMENTED` 文案保留（无害）。

## 3. 后端契约（轨道 A）

### 3.0 cloudId 语义（定死，不改 shared）
- `cloudId` = 规范化 `"<owner>/<repo>"`（GitLab 顶级组项目 path、GitHub owner/repo），**不是**上游数字 id。与现有 registry.ts 实现一致，**本阶段不改 shared**，`POST /api/repos` 云端 body 维持 `{ type, remoteUrl, credentialId }`（shared/src/api.ts 判别联合不变）。
- remoteUrl 白名单解析为**两段 owner/repo**（现正则 `^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$`）；**GitLab 子组不在本阶段范围**（`group/sub/project` → 422 VALIDATION_FAILED）。
- archived 恢复：cloudId 保持原值不覆盖。
- **凭据关联**：`Repository` 无 credentialId 字段（不改 shared）；poller 按 `repo.type` 取该平台唯一凭据（每平台仅 1 条，见 §3.6）。

### 3.1 GET /api/cloud/repos 真实实现
- `GET /api/cloud/repos?platform=github|gitlab`（platform 必填，zod；缺失/非法 → `400 VALIDATION_FAILED`）。
- **上游端点**：GitHub `GET https://api.github.com/user/repos?per_page=100&affiliation=owner,collaborator,organization_member`（30/页默认，显式 per_page=100）、GitLab `GET https://gitlab.com/api/v4/projects?membership=true&simple=true&per_page=100`（不设 membership 会列出公开项目）——**翻完所有页**（`Link: rel="next"` / `x-next-page`）再返回，不静默截断。
- 返回 `CloudRepo[]`（`{id, name, url}`）：`id`=owner/repo 路径、`name`=仓库名、`url`=GitHub `html_url` / GitLab `web_url`（**校验落在白名单域** `https://github.com/...`/`https://gitlab.com/...` 后才返回）。
- 无凭据 → `404 CREDENTIAL_NOT_FOUND`；上游 401 → `401 CREDENTIAL_INVALID`（提示删除重加）；限流见 §3.7。
- 按 `name` 排序返回；**不过滤已注册仓库**（前端据注册状态置灰）。
- **API 调用域固定为官方 API 域**（api.github.com / gitlab.com/api），仓库 URL 不用于 API 调用（API 路径从 owner/repo 推导），SSRF 不放松；`redirect: manual` 不跟随重定向。

### 3.2 云端仓库注册
- `POST /api/repos` 云端分支：`{ type: "github"|"gitlab", remoteUrl, credentialId }`。
- **校验**：remoteUrl 白名单两段解析（§3.0）；`credentialId` 必须存在且 platform 与 repo.type 匹配（server.ts 现有校验保留）。
- `watchOptions.cloudPoll=false` 时不启动 poller。
- 重复注册语义同 Phase 2：active→409，archived→恢复 200。

### 3.3 云端事件轮询器（cloudPoller）

**游标规则（取代 Phase 0 §6 云轮询句）**：Phase 0 §6 写"时间边界以事件 created_at 严格大于上次 checkpoint 为准"，本阶段改为**以事件 id 为游标**（理由：同秒多条事件 created_at 打平会漏/重；GitHub/GitLab 事件 id 单调递增）。Phase 0 §6 相应句由本节取代。

- **频率**：每仓库 5 分钟（复用 gitPoller 调度模式，构造参数注入 `intervalMs`）；启动立即首轮（先建 checkpoint 基线）。
- **GitHub events**：
  - `GET https://api.github.com/repos/{owner}/{repo}/events?per_page=100`，**跟随 `Link: rel="next"` 翻页**，直到命中已知 event id 或无 next 为止。
  - 去重：`ETag`/`If-None-Match`（304 不入库）+ 每仓库 `lastEventId` checkpoint（仅取 id 递增的新事件）。
  - **窗口限制（写明）**：官方 events 时间线最多 300 条、仅最近 30 天；`X-Poll-Interval` 常见 60s（5min 合规）。此窗口外的事件不可得，属已知可接受边界。
- **GitLab events**（`after` 是日期不是 id，已核对官方文档）：
  - `GET https://gitlab.com/api/v4/projects/{id}/events?per_page=100&sort=desc`（GitLab Events API 无 keyset 分页，只有 page/per_page）；`{id}` = cloudId（owner/repo）**URL-encode 后作为 path 参数**（`/projects/group%2Frepo/events`）。
  - 增量策略：逐页翻（`x-next-page`）直到命中 `lastEventId` 为止；再按 `id > lastEventId`（GitLab event id 为整数，**数值比较**）过滤入库。
- **事件映射**（→ Event.category="cloud"，`source`='github'|'gitlab'，`filePath` 省略）：
  - **GitHub PushEvent** → `cloud_push`：`ref`=payload.ref；`beforeHash`=payload.before（新建分支为全 0）；`afterHash`=payload.after；`commitCount`=**payload.size**（fallback `payload.commits.length`，因 commits 最多 20 条）；`pusher`=actor.login。
  - **GitHub PullRequestEvent**：`action=opened`→`pr_open`；`action=closed` 且 `payload.pull_request.merged===true`→`pr_merge`；`action=closed` 且未 merged→`pr_close`；其余 action 忽略。（GitHub 无 `merged` action。）字段来源：`number`=`payload.pull_request.number`、`title`=`payload.pull_request.title`、`author`=`payload.pull_request.user.login`、`url`=`payload.pull_request.html_url`。
  - **GitHub IssuesEvent**：仅 `opened`→`issue_open`、`closed`→`issue_close`，其余忽略。字段来源：`number`=`payload.issue.number`、`title`=`payload.issue.title`、`author`=`payload.issue.user.login`、`url`=`payload.issue.html_url`。
  - **GitLab（按 `target_type` + `action_name` 联合映射，字段以 Events API 实际响应为准：`id/project_id/action_name/target_id/target_iid/target_type/author_id/target_title/created_at/author_username/push_data`）**：
    - `target_type` 响应为 `"Issue"`/`"MergeRequest"`；`action_name` 除 opened/closed/merged 外还有 `"commented on"`/`"created"`/`"approved"`/`"accepted"` 等 → **只映射 Issue: opened/closed、MergeRequest: opened/closed/merged，其余一律忽略**。
    - MergeRequest：`opened`→`pr_open`、`closed`→`pr_close`、`merged`→`pr_merge`；Issue：`opened`→`issue_open`、`closed`→`issue_close`。
    - 字段来源：`number`=**`target_iid`**（**不是 `iid`，响应无此字段；`target_id` 是全局 id 别用**）；`title`=`target_title`；`author`=`author_username`（或 `author.username`）；`url` 响应上**没有 web_url**（`author.web_url` 是用户主页）→ **构造**：`{remoteUrl}/-/merge_requests/{target_iid}` / `{remoteUrl}/-/issues/{target_iid}`（remoteUrl 已规范化，天然在白名单域）。
    - push 事件：`target_type=null`、`action_name="pushed"`，数据在 **`push_data`**（`push_data.ref`/`push_data.commit_from`/`push_data.commit_to`/`push_data.commit_count`）→ `cloud_push`：`ref`=push_data.ref ?? ''、`beforeHash`=push_data.commit_from ?? ''、`afterHash`=push_data.commit_to ?? ''、`commitCount`=**`push_data.commit_count ?? 0`**（普通 push 为实际值，**只有** bulk push 超限时才是 0 + 字段 null；null 填充规则保留，不写死 0）。
  - **timestamp**：用**上游 created_at**（否则时间线失真）。
  - **事件 id**：用既有 `deterministicEventId(kind, key)`（backend/src/git/eventId.ts，签名两参）：`deterministicEventId('cloud', "<platform>:<repoId>:<上游事件id>:<action>")`——崩溃重放幂等（EventStore 按 id 幂等）。
  - **事件 id 比较**：按**数值比较**（`Number`/`BigInt`），**不按字典序**（GitHub id 是十进制字符串、GitLab 是整数；`"9" > "10"` 字典序会漏事件）。
- **写入**：复用 EventStore 单写者队列（seq 全局递增）。

### 3.3a 限流退避（调度决策，区别于 §3.7 的响应层 403→429 分类）

> 说明：§3.7 的 403 分类是**API 返回码**层面（本次请求返回什么）；本节是**下一次轮询时间**的调度决策（退避多久）。两者独立，勿混为一谈。

- **触发**：每次上游响应（含 200）读 `X-RateLimit-Remaining`，**<10** 触发退避；或收到 429（或 403+限流头，同 §3.7 分类）触发。
- **曲线**：指数退避 **1min → 2min → 4min → … 上限 30min**；恢复后回到正常 5min 周期；**成功一次后清零**（退避计数与 backoffUntil 重置）。
- **计算**：优先用上游 `Retry-After`（秒）或 `X-RateLimit-Reset`（**epoch 秒**，换算为 `backoffUntil` ISO 字符串）计算 `backoffUntil`；两者皆无则按指数曲线。**单位约定**：`backoffUntil` 为 ISO 时间戳、`details.retryAfterMs` 为**毫秒**、`details.resetAt` 为 ISO 字符串——实现时统一换算，禁止 s/ms 混用。`backoffUntil` 与 `backoffAttempt` 写入 CloudState（§3.4）。
- **GitLab 429**：同样处理（GitLab 无 `X-RateLimit-Remaining`，用 429 的 `Retry-After`，无则默认 1min 起步）。
- **304 语义**：上游返回 304（ETag 未变）→ 更新 `lastPollAt`、保留原 `etag`/`lastEventId`；304 不计入 GitHub rate limit（速率头可能仍返回，读之但不变更退避状态）。
- **退避期间**：watcherState 保持 `running`（轮询未失败，仅推迟，§3.8）。

### 3.4 checkpoint 与初始基线
- 复用 `repo_state`（db.ts 已有 `getState`/`setState` 泛型；本地/云仓库互斥，key 按 repoId 复用安全）。
- `CloudState` 形状：`{ lastEventId: string | null, etag: string | null, lastPollAt: string | null, backoffUntil: string | null, backoffAttempt: number }`（`backoffAttempt` 记录第几次退避，用于指数曲线 1→2→4min 递增，持久化以支持 daemon 重启后续用）。
- **初始基线**：首次轮询只记录 checkpoint（ETag / 当前最新事件 id），**不把历史事件重放入库**（与 Phase 1 本地基线同原则）；之后只入库 `id > lastEventId`。
- **重启续用**：daemon 启动遍历非归档仓库，读 CloudState 续用（含 backoffAttempt/backoffUntil）；不重放历史、不漏新事件。

### 3.5 HTTP 底座（零新依赖）
- **不新增 undici**（backend 依赖里没有；Phase 3 为零新依赖基线）。用 **Node 20+ 内置 global fetch**。
- 注入缝：cloud 客户端/poller 构造函数接受 `{ fetch, now, intervalMs, backoff }`（`FetchLike` transport 接口，与 Phase 1F/3 依赖注入同模式；GitPoller 已有 intervalMs 构造先例）。
- 测试用假 fetch（不真发请求）；退避断言注入假 `now`，**不真等 1min**。

### 3.6 凭据访问与生命周期
- 每平台仅允许 1 条凭据（现有 CREDENTIAL_EXISTS）。poller 按 `repo.type` 取该平台唯一凭据的 token（**仅内存持有**）；`CredentialStore` 增加只读访问器 `getTokenForPlatform(platform): string | null`（token 不出后端进程）。
- **删除凭据（DELETE /api/credentials/:id）**：停止依赖该凭据的云仓库 poller，并将其 `watcherState` 置 `error`。

### 3.7 状态码/错误码（对 Phase 0 §5 的补充，按 Phase 2 先例显式声明）
- **新增**：`429 CLOUD_RATE_LIMITED`（`details: { retryAfterMs?: number, resetAt?: string }`）；上游 401 → `401 CREDENTIAL_INVALID`（新 code）。
- **403 分类**：上游 403 且（`X-RateLimit-Remaining: 0` 或带 `Retry-After`）→ `429 CLOUD_RATE_LIMITED`；否则 → `403 FORBIDDEN`。**注意阈值分层**：仅 **403 响应**看余量是否 `0` 决定返回码；**200 响应**的 `X-RateLimit-Remaining < 10` 走 §3.3a 退避调度，不改本次返回码。
- **上游 404**（仓库不存在或 token 无权访问该仓库）→ `404 REPO_NOT_FOUND`。
- `platform` 缺失/非法 → `400 VALIDATION_FAILED`。
- 前端 `errors.ts` 补：`ERROR_MESSAGES` 新增 `CREDENTIAL_INVALID`、`CLOUD_RATE_LIMITED`（`FORBIDDEN`/`VALIDATION_FAILED`/`REPO_NOT_FOUND` 已存在，无需重复）；`STATUS_CODE_FALLBACK`（数字键）新增 `401 → CREDENTIAL_INVALID`、`429 → CLOUD_RATE_LIMITED`。

### 3.8 daemon 集成（补全，否则云仓库不被轮询）
- **启停**：`POST /api/repos` 成功后启动 CloudPoller（server.ts 已调 onRepositoryStart）；archived 恢复同；`daemon.startRepository` 去掉 `type !== 'local' → return` 的短路，云仓库启动 CloudPoller；归档 DELETE → `stopRepository` 停 CloudPoller；`MonitoringService.start()` 遍历非归档仓库续用 checkpoint。
- **状态**：轮询成功 → `registry.touch(id)` 更新 lastSyncedAt（`/api/status` 与 SyncStatus 依赖）；`watcherState` 对云仓库反映 poller 状态：正常运行 `running`、上游 401（凭据失效）→ `error`、429 退避中 → `running`（轮询未失败，仅推迟）。
  - **`error` 状态保持机制**：现有 watcherState 由 watchers/pollers map 推导（poller 一停只能返回 `stopped`）；需新增 `errored` 集合（repoId→error 原因），watcherState 推导时优先读 errored 集合，`stopRepository`/恢复注册时清理。
- `pollers` map 类型扩为可容纳 CloudPoller。

## 4. 前端契约（轨道 B）

- ReposManage 云端 Tab：
  1. 选 platform；无凭据 → 引导 `POST /api/credentials`（token 安全 UI 不变：`type=password`、不落 localStorage、不打日志）。
  2. 有凭据 → `GET /api/cloud/repos?platform=` 渲染 `CloudRepo[]`（按 name 排序），已注册置灰；勾选后逐个 `POST /api/repos` 注册。
  3. 错误提示：`CREDENTIAL_NOT_FOUND`→"先添加凭据"、`CREDENTIAL_INVALID`(401)→"token 失效，请删除重加"、`CLOUD_RATE_LIMITED`(429)→"上游限流，稍后重试"（可显示 details.retryAfterMs）、`FORBIDDEN`(403)→"权限不足"、`VALIDATION_FAILED`(400)→"输入格式有误"。
- EventItem：cloud 事件渲染（`cloud_push` 显示 ref/commitCount/pusher；`pr_*`/`issue_*` 显示 number/title/author，外链上游 url）。
- SyncStatus：显示 lastSyncedAt / watcherState（含云端轮询状态）。

## 5. 安全约束（沿用 Phase 0 §7，无放宽）

- token 只在 config.json（600），不入响应/日志/detail；上游 401 只给通用提示不回显 token。
- remoteUrl 白名单两段解析；SSRF：仅官方 API 域，`redirect: manual`。
- CloudRepo.url 校验落白名单域；API 路径从 owner/repo 推导。
- 不设 `Access-Control-Allow-Origin: *`；修改类 Origin 校验同 Phase 2。

## 6. 退出标准（Exit Criteria，可测）

1. **cloud repos 列表**：mock fetch 返回多页 → `GET /api/cloud/repos` 翻完所有页返回 `CloudRepo[]`（name 排序）；无凭据 404；上游 401→`401 CREDENTIAL_INVALID`；403+限流头→`429 CLOUD_RATE_LIMITED`、403 无头→`403 FORBIDDEN`；platform 缺失→`400 VALIDATION_FAILED`。
2. **云端注册**：remoteUrl 白名单（非 github.com/gitlab.com、GitLab 子组→422）；重复 active→409、archived→200 恢复；cloudId=owner/repo 记录正确；credentialId 平台不匹配→400。
3. **轮询去重**：同一上游事件 id 重复返回 → 只入库一次（ETag 304 不入库；id 过滤不重复）。
4. **事件映射**：GitHub PushEvent→cloud_push（commitCount=payload.size）、PR opened/closed+merged/closed+未merged→pr_open/pr_merge/pr_close、issue opened/closed→issue_open/issue_close；**GitLab**：target_type("Issue"/"MergeRequest")+action_name 联合映射→pr_*/issue_*（number=target_iid、title=target_title、author=author_username、url 构造 /-/merge_requests|issues/{target_iid}，其余 action 忽略）；GitLab push→cloud_push（ref=push_data.ref ?? ''、beforeHash=push_data.commit_from ?? ''、afterHash=push_data.commit_to ?? ''、commitCount=**push_data.commit_count ?? 0**，仅 bulk 超限为 0）；detail 字段齐全且过 zod。
5. **初始基线**：注册含历史事件的云端仓库，首轮轮询不入库历史只建 checkpoint；后续新事件才入库。
6. **限流退避**：mock `X-RateLimit-Remaining: 5` → backoffUntil = now + 1min（注入假 now）；连续两次低余量 → 2min；上限 30min；成功一次后清零；GitLab 429 同（Retry-After 优先）。
7. **daemon 集成**：注册云仓库后 poller 被启动（非 local 短路已去除）；轮询成功 lastSyncedAt 更新；删除凭据 → 该平台云仓库 poller 停止且 watcherState='error'；**daemon 重启后 checkpoint 续用（不重放历史、不漏新事件）**。
8. **前端云端 UI**：无凭据引导、有凭据拉列表勾选注册、`CREDENTIAL_NOT_FOUND`/`CREDENTIAL_INVALID`/`CLOUD_RATE_LIMITED` 提示、cloud 事件渲染、SyncStatus 显示。
9. **token 安全**：全程无 token 入 localStorage/日志/响应/事件 detail；config.json 600。
10. `bash scripts/test.sh` 全绿（脚本自校验通过，frontend + backend + shared 全过）。

## 7. 非本阶段范围（禁止）

- Webhook 接收端点（二期）
- 手机端、E2E
- 修改 `scripts/test.sh`
- **改 shared**（本阶段 cloudId 维持 owner/repo、不新增 credentialId 字段；如后续需要再单独过审）

## 8. 协调点

- 前后端契约已由 Phase 0 §5 与 shared 类型定型；分歧报 opencode，必要时回 codex。
- 两轨道完成后各自发 `[DEV-DONE]` 给 codex，独立 3 连 PASS；opencode 在双轨过审后统一跑测试验收。
