# Repo Watch — Phase 10a Spec v2：云端仓库镜像（文件预览真实可用）+ Star 提示 v2

> 状态：v2（正文已落地 codex 第 1 轮全部意见），待重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：grill-with-docs 需求拷问（2026-12-28 完成）+ Phase 4（云端仓库）+ Phase 8W（高亮）
> 产出方：pi（后端，轨道 A）+ codebuddy（前端，轨道 B）——并行
> 审核者：codex
> v2 变更（正文落地）：§5.7 边界断言改为 git diff --name-only 范围断言（本阶段允许改 backend）；§3.1/§3.2 镜像改 `git clone --filter=blob:none`（保留全史，git 历史真实可用）；§3.1 克隆禁交互（GIT_TERMINAL_PROMPT=0 + credential.helper= 空 + 600s 超时 + 失败清半成品重试 3 次 + 私有仓口径）；§3.4 状态机定死（mirror 响应体 {status,lastSyncedAt}、StarPrompt confirm 触发 repo-watch-star-clicked + visibilitychange/focus、旧键 repo-watch-star-dismissed 继续尊重）；§3.1 409/502 覆盖 /file/history；非阻塞全部采纳（credentials.ts 路径更正、owner/repo 校验、.gitignore、syncing 幂等、fake timers、pull 失败 status）。

---

## 1. 背景

**问题**：云端仓库（GitHub/GitLab）注册后，文件树/预览/下载显示"路径无效"——现有 fileService 只对本地路径读盘，云端仓库无本地副本。

**方案（用户已定）**：注册云端仓库时自动克隆到本地镜像目录 `~/.repository-control/mirrors/<repoId>/`，定期 pull 更新；文件树/预览/下载/git 历史**全部复用现有本地逻辑**（fileService 指向镜像目录）。

**Star 提示 v2（用户已定）**：关闭后 3 天重现；点链接回来问「star 了吗？」；有 GitHub PAT 自动调 `GET /user/starred` 验证（已 star→感谢+永久关闭；未 star→再给链接；无 PAT/检测失败→信任用户回答）。

## 2. 交付物

### 轨道 A（pi，backend/）
```
backend/src/
├── mirror/
│   ├── mirrorManager.ts   # 镜像生命周期：clone/pull/状态机/重试
│   └── mirrorPaths.ts     # ~/.repository-control/mirrors/<repoId>/ 路径管理
├── services/fileService.ts # resolveRoot(repo)：local→repo.path；cloud→mirrors/<repoId>（经 mirrorManager）
├── services/credentials.ts # 新增 starCheck 所需（复用已存 GitHub PAT，实际文件路径以现有代码为准）
├── cloud/githubClient.ts（或等价位置） # 新增 checkStarred(owner, repo)：GET /user/starred/{owner}/{repo}
├── http/server.ts          # 新增 POST /api/repos/:id/mirror/sync、GET /api/repos/:id/mirror、GET /api/github/starred
├── daemon.ts               # 启动时为云端仓库确保镜像（异步）；pull 并入云轮询成功后
└── test/...                # mirrorManager 单测（临时裸仓模拟远端 + 失败重试 + 禁交互）
```

### 轨道 B（codebuddy，frontend/）
```
frontend/src/
├── components/StarPrompt.tsx   # v2 三态（ask → confirm → done/thanks）+ 3 天重现 + PAT 自动检测
├── api/endpoints.ts            # getMirrorStatus / syncMirror / checkStarred
├── pages/RepoDetail.tsx        # 云端仓库镜像状态徽标（syncing/ready/error + lastSyncedAt）+ 手动同步按钮
└── test/...                    # starPrompt v2 + 镜像状态测试
```

## 3. 后端契约（轨道 A）

### 3.1 镜像生命周期（禁交互/超时/重试定死）
- **创建**：`POST /api/repos`（cloud 分支）成功后异步克隆到 `~/.repository-control/mirrors/<repoId>/`。
- **克隆命令（定死）**：`git clone --filter=blob:none <remoteUrl> mirrors/<repoId>`（**blob:none 保留全史提交**，按需取 blob——git 历史/事件中的历史 sha 全部可用）；env `GIT_TERMINAL_PROMPT=0` + `-c credential.helper=`（**禁交互**，无 TTY 不会挂死等口令）；**600s 超时**（spawn 超时 kill）；**失败先删除半成品目录 `mirrors/<repoId>` 再重试**，共 3 次（指数退避），全失败 → `status="error"`。
- **私有仓口径**：注册列表无 private 字段 → 靠克隆快速失败（禁交互下立即失败而非挂死）→ `status="error"` + 前端提示「仅支持公开仓库镜像」。
- **更新**：并入云轮询周期（每 5 分钟，cloudPoller 成功后 `git pull --ff-only`；失败/force-push 只记日志，**status 保持 ready 不标 error**，下次轮询重试）。**手动**：`POST /api/repos/:id/mirror/sync` → 202；**syncing 中再调 → 202 幂等**（不排队不报错）。
- **镜像目录安全**：`mirrors/<repoId>/` 在 `~/.repository-control/`（700）下；fileService 路径安全中间件（realpath 包含性、.git 排除、MIME 白名单）**原样复用**，root 换成镜像目录。
- **MIRROR_SYNCING/MIRROR_ERROR 适用范围**：`files`、`file`、`file/download`、**`file/history`** 四个端点：syncing → `409 { error.code: "MIRROR_SYNCING" }`；error → `502 { error.code: "MIRROR_ERROR" }`。
- **归档/删除仓库**：镜像目录保留（简单；不提供删除）。
- **GitLab**：同机制；**MVP 仅支持公开仓库镜像**，私有仓按上述 error 口径提示。

### 3.2 fileService 适配与 git 历史
- `fileService.resolveRoot(repo)`：`type=local` → `repo.path`（现状）；`type=github|gitlab` → `mirrors/<repoId>`。
- **git 历史**：镜像为完整 clone（blob:none），历史 sha 的 `git show`/`rev-parse`/`ls-tree` 全部可用（blob 按需从远端取，首次访问稍慢属预期）。
- 事件监控不受影响（fs 监听只对 local；云端靠轮询/webhook 事件）。

### 3.3 Star 检测端点
- `GET /api/github/starred?owner=<o>&repo=<r>` → **校验** owner/repo 匹配 `^[A-Za-z0-9_.-]+$` 且 `encodeURIComponent` 后拼 `https://api.github.com/user/starred/{o}/{r}`（防路径注入）；用已存 GitHub PAT 调用：204 → `{starred: true}`；404 → `{starred: false}`；无 PAT → `{starred: null, reason: "NO_CREDENTIAL"}`；上游 401/限流 → `{starred: null, reason: "..."}`（脱敏）。

### 3.4 状态机与前端触发（定死）
- `GET /api/repos/:id/mirror` → **响应体**：`{ status: "syncing"|"ready"|"error", lastSyncedAt: string|null, message?: string }`（message 仅 error 态、脱敏）。
- **StarPrompt v2 三态触发（定死）**：
  - `ask`（现卡片）→ 用户点链接时写 `localStorage["repo-watch-star-clicked"]="1"`；
  - 用户回站（页面 `visibilitychange`→visible 或 `focus`，且 `star-clicked` 存在）→ 进入 `confirm` 态（问「你 star 了吗？」+ yes/no）；
  - yes → 调 `/api/github/starred`：`true` → 「感谢 ⭐」+ 永久关（`repo-watch-star-done="1"`）；`false` → "还没 star 哦" + 再给链接（3 天循环）；`null` → yes 直接永久关（信任用户）。
  - no / 关闭 → 写 `repo-watch-star-dismissed-at=<now>`，**3 天后重现**（时间判断用**可注入 now()** / 测试 fake timers）。
- **旧键处置（定死）**：Phase 9.1 已上线的 `repo-watch-star-dismissed="1"` **继续尊重**（值为 "1" → 视为 dismissed-at 未知 → 按当前时间起 3 天后重现一次，之后走新时间戳逻辑）；`frontend/test/starPrompt.test.tsx` 的既有断言按此同步（列入 [DEV-DONE] 清单）。

### 3.5 安全约束
- 克隆 URL 来自注册白名单（github.com/gitlab.com）；GIT_TERMINAL_PROMPT=0；PAT 不进 URL/日志（镜像克隆对公开仓不需要 PAT）。
- 镜像目录读取沿用全部路径安全（realpath 包含性、.git 排除、MIME 白名单）。
- star 检测只调官方 API 域，owner/repo 校验 + encodeURIComponent。

## 4. 前端契约（轨道 B）

- **StarPrompt v2 三态**（§3.4）+ yes/no 按钮 + 关闭按钮（aria-label）。
- **RepoDetail 云端仓库**：镜像状态徽标（syncing/ready/error + lastSyncedAt）+ 手动同步按钮（调 sync 端点）；syncing/error 时文件区显示对应提示。

## 5. 退出标准（可测）

1. **镜像创建（后端）**：注册云端仓库（mock 远端 = 本地裸仓，git daemon 或 file:// URL）→ 镜像目录创建、status ready；克隆失败（不可达 URL）重试 3 次后 error；**克隆调用断言**：env GIT_TERMINAL_PROMPT=0、credential.helper= 空、blob:none。
2. **文件端点（后端）**：镜像 ready 后 files/file/download/**file/history**（历史 sha）全部 200；穿越/`.git/` → 422；syncing → 409 MIRROR_SYNCING；error → 502 MIRROR_ERROR。
3. **同步（后端）**：远端新 commit → pull 后文件内容更新；`POST /mirror/sync` → 202；syncing 中重复调 → 202 幂等。
4. **star 检测（后端）**：mock 上游 204→{starred:true}、404→{starred:false}、无 PAT→{starred:null,reason:NO_CREDENTIAL}、401 脱敏；owner/repo 非法字符 → 400。
5. **StarPrompt v2（前端）**：三态流转（click 写 star-clicked → focus 进 confirm）+ yes 检测 mock（true→感谢+done / false→再给链接 / null→信任）+ no/关闭写 dismissed-at + 3 天重现（fake timers）+ 旧键 repo-watch-star-dismissed="1" 尊重（[DEV-DONE] 列改动断言）。
6. **镜像状态 UI（前端）**：云端仓库 RepoDetail 显示状态徽标 + lastSyncedAt + 同步按钮；syncing/error 提示。
7. **构建与边界**：`npm run build`/`typecheck`/`lint` 全过；`bash scripts/test.sh` 全绿；**边界断言**：`git diff --name-only` 仅允许 `backend/**`、`frontend/**`、`docs/**`（本阶段允许改 backend），且 `scripts/test.sh` 与 `e2e/**` 无改动。
8. **既有测试**：frontend ≥ 94 + 新增、backend ≥ 117 + 新增；不删用例；允许改与新行为冲突的既有断言（[DEV-DONE] 列清单）。
9. **阶段验收（opencode）**：注册真实 GitHub 公开仓 → 镜像 ready → 文件树/预览/下载/历史（历史 sha）可用；Star v2 流程；验收后停 daemon 释放 6500。

## 6. 非本阶段范围（禁止）

- 私有仓库镜像（MVP 仅公开仓）
- 任务系统（Phase 10b）
- 修改 `scripts/test.sh`

## 7. 协调点

- 双轨并行：pi（镜像/star 检测）+ codebuddy（StarPrompt v2/镜像状态 UI）；契约交汇点：mirror status 端点、star 检测端点。
- 各轨 `[DEV-DONE]` 给 codex 独立 3 连 PASS；双轨过审后 opencode 统一验收。
