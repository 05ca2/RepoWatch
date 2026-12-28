# Repo Watch — Phase 9 Spec v3：E2E 测试 + Token 系统钥匙串集成

> 状态：v3（已吸收 codex 第 1、2 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：Phase 0 v5.1（二期遗留：E2E、Token 钥匙串）+ Phase 4/7（凭据与 webhook 密钥现状）
> 产出方：pi（后端，轨道 A）+ codebuddy（测试+文档，轨道 B）——并行
> 审核者：codex
> v2 变更：`security -i` 传值机制 + 转义/回读校验（B1）；find -w 换行/exit44/超时/锁定语义（B2）；迁移顺序与回退 + 可用性探测 + 字段映射（B3）；异步波及面全列（B4）；E2E 端口/前置构建/场景细化（B5）；既有断言冲突逐条列出（B6）。
> v3 变更：补全既有断言改法清单（webhook.test.ts:239、cloudDaemon 异步调用点补 await）；文档口径同步归属（README→pi、Manual.tsx→codebuddy）；TokenStore 注入缝写死（KeychainTokenStore 构造参数 + CredentialStore/createServer 可注入）。

---

## 1. 背景与目标

完成一期遗留：**E2E 测试（Playwright）** 与 **Token 系统钥匙串集成**。Token（GitHub/GitLab PAT、webhookSecret）从 `config.json`（600）迁到 **macOS 钥匙串**，配置与密钥分离；非可用时回退 600 文件。

## 2. 交付物

### 轨道 A（pi，backend/）
```
backend/src/
├── secrets/
│   ├── tokenStore.ts      # TokenStore 接口 + 可用性探测 + 实现选择
│   ├── keychainStore.ts   # macOS：security -i（命令文本经 stdin，见 §3.1）
│   └── fileTokenStore.ts  # 600 文件（fallback）
├── config.ts              # config.json 不再存 secret；迁移（§3.2）
├── services/credentials.ts        # 改走 TokenStore（同步→异步）
├── cloud/webhookSecret.ts         # 改走 TokenStore（同步→异步）
├── cloud/webhook.ts               # verifyGithubSignature/constantTimeEquals/webhookConfigResponse 改异步
├── cloud/cloudPoller.ts           # token provider 签名改 () => Promise<string|null>
├── http/server.ts                 # register 校验 credentials.has 改 await
├── daemon.ts                      # token provider 传 Promise；start 时迁移
└── test/...                       # keychain 抽象单测（mock security）+ 迁移 + 回归
```

### 轨道 B（codebuddy，测试 + 文档）
```
e2e/                        # 新目录，不进根 workspaces（保 test.sh 绿）
├── package.json            # 唯一依赖 @playwright/test
├── playwright.config.ts    # webServer 起 daemon（临时 REPO_WATCH_HOME）；workers:1, fullyParallel:false
└── tests/*.spec.ts         # 见 §4
frontend/src/pages/Manual.tsx   # 文案更新：token 存储描述从"config.json(600)"改为"系统钥匙串（macOS）/600 文件（回退）"（§3.2 文档口径）
```

### 轨道 A 文档
```
README.md                   # §4 数据存储、§6 安全 的 token 存放描述同步（pi 改）
```

## 3. 后端契约（轨道 A）

### 3.1 TokenStore 抽象与 `security` 传值（实测定死）
- 接口（异步）：`TokenStore { get(account): Promise<string|null>; set(account, value): Promise<void>; delete(account): Promise<void>; has(account): Promise<boolean>; probe(): Promise<boolean> }`。
- **注入缝（定死，测试与实现都要用）**：
  - `KeychainTokenStore` 构造可注入 `{ securityBin?: string; keychainPath?: string; timeoutMs?: number }`（默认 `/usr/bin/security` + login 钥匙串 + 3000ms）。
  - `CredentialStore(configFile, tokenStore?)`、`createServer({ ..., tokenStore? })` 可注入；缺省走「probe → keychain/file」。
- **实现选择**：`probe()` 为真才用 keychainStore，否则 fileTokenStore。`probe()` = 对探针 account 做 **set+get+delete 回环**（3s 超时内），任一步失败/超时 → false。
- **macOS `security` 调用机制（定死）**：用 **`security -i`**（命令文本经 stdin，argv 只见 `security -i`，token 不进进程参数/日志），默认 login 钥匙串，service 名 `repo-watch`：
  - `set`: stdin = `add-generic-password -a <account> -s repo-watch -w "<escaped>" -U\n`；**写入后必须回读校验**：`find-generic-password -a <account> -s repo-watch -w` 读回值（剥离一个尾 `\n`）必须**逐字等于入参**，不等则抛错（`-i` 单命令失败退出码不可靠，不能只信 exit code）。
  - `get`: `find-generic-password -a <account> -s repo-watch -w`；输出**只剥离一个尾 `\n`**（不得 `trim()` 全空白）；exit 44（未找到）→ 返回 `null`；其他非 0 → 抛错。
  - `delete`: `delete-generic-password -a <account> -s repo-watch`；exit 44 → 视为成功（幂等）；其他非 0 → 抛错。
  - **转义规则（`set` 入参）**：拒绝含 `\n`/`\r` 的值（token 为 hex 无换行）；`\` → `\\`、`"` → `\"`；其余原样。
  - **超时与锁定**：**所有 `security` 调用 3s 超时**（spawn + kill 树）；超时/钥匙串锁定（find 挂起）→ 按"keychain 不可用"处理（`probe` false / `get` 抛 `TokenStoreUnavailable`）。
- **降级语义（webhook 热路径）**：`get` 抛 `TokenStoreUnavailable` 时，webhook 验签**不得 500**——按"未配置密钥"处理（403，与现状一致）；凭证 CRUD 抛该错时返回 503 + 脱敏 message。

### 3.2 迁移（顺序、回退、字段映射定死）
- **触发**：仅在 `runDaemon` 的 `start` 路径执行（`status/list/register/archive/rebuild` 只读 config.json，不得写）。
- **顺序**：① `probe()` 判定可用；② 逐个 `set(account, token)` **并回读校验**；③ 全部成功后才改 `config.json`（原子写 600）——**任何一步失败 → config.json 保持原样、记警告（不含 token 及其长度/前缀）、本次继续用 fileTokenStore**；绝不"删了 config 但 keychain 没写成功"。
- **字段映射（按现状代码）**：`credentials: [{id, platform, token, scopes, createdAt}]` → 保留 `{id, platform, scopes, createdAt}`、**删 `token`**；`webhookSecret` 键整体删除。keychain account：`credential:<id>` 与 `webhook-secret`。
- 迁移前写 `config.json.bak`（600）留退路；迁移成功后清理。
- **读取路径**：`getTokenForPlatform(platform)` 按 platform 定位 credential（同 platform 仅一条，`credentials.ts` 已禁止重复），从 keychain 读 `credential:<id>`。

### 3.3 异步波及面（全列，签名允许同步→异步）
- `services/credentials.ts`：`has/platformOf/getTokenForPlatform/create/delete/list` → async。
- `daemon.ts:71`：cloudPoller 的 token provider 由 `() => string|null` 改为 **`() => Promise<string|null>`**（cloudPoller 内部 await）。
- `cloud/webhook.ts`：`verifyGithubSignature`/`constantTimeEquals`/`webhookConfigResponse` → async（`webhookConfigResponse(secrets)` 改 async）。
- `http/server.ts`：register 校验里 `credentials.has(...)` → `await`；webhook 路由 await 验签。
- **HTTP 行为不变**（响应码/脱敏/一次性明文/不回显），仅内部签名同步→异步。

### 3.4 安全约束
- token 不进日志/响应/事件 detail/进程参数（`security -i` stdin 传值）；config.json 无 secret。
- 回归：credentials CRUD / webhook rotate 一次性明文 / `GET /api/credentials` 不回显 / webhook 验签 —— 行为不变。

## 4. E2E 测试（轨道 B）

### 4.1 工程边界与前置（定死）
- `e2e/` 独立 package.json + lockfile；唯一依赖 `@playwright/test`（Chromium，`npx playwright install chromium`）。
- **前置条件**：① 先 `npm run build`（backend tsup + frontend vite），**`backend/dist/cli.js` 与 `frontend/dist/index.html` 必须存在**（否则页面 404）；② **6500 端口空闲**（验收前停常驻 daemon）。
- `playwright.config.ts`：`workers: 1`、`fullyParallel: false`（单 daemon + 单端口，并行互扰）；webServer 用 `node backend/dist/cli.js start --no-open` + 临时 `REPO_WATCH_HOME`，结束自动停。
- **验收命令**：`cd e2e && npm install && npx playwright install chromium && npx playwright test`（独立于 `scripts/test.sh`，不动锁死脚本）。

### 4.2 场景（定死 6 条）
1. **App 加载**：Dashboard 渲染统计卡片（stat-total 等 data-testid）。
2. **本地仓库注册**：临时**目录**（**不要求 git**——registry 只校验目录存在+可读，isGit 仅标记）→ ReposManage 输入路径 → 注册 → 列表出现。
3. **主题切换持久化**：切亮色 → `data-theme="light"` → 刷新仍亮色。
4. **用户手册**：`/manual` 渲染 9 个 h2（逐字）。
5. **事件流（核心）**：注册仓库 → 写文件 → RepoDetail 事件流出现该事件（**先等 SSE 连接建立，用 `expect.poll` 长超时 10s，禁 sleep**）。
6. **文件预览高亮**：预览 `.ts` → 出现 `hljs-keyword` span。
- 失败截图 `e2e/test-results/`。

## 5. 退出标准（可测）

1. **TokenStore 单测（后端，mock `security` 可执行）**：set/get/delete 参数正确（经 stdin、argv 仅 `security -i`）；**往返用例**：含 `"`、`\`、空格的值 → get 读回逐字相等；`find -w` 输出只剥一个尾 `\n`；exit 44 → null；超时/锁定 → `TokenStoreUnavailable`；file fallback 读写删除。
2. **迁移**：造 `config.json` 含旧 token（credentials[].token + webhookSecret）→ start（mock keychain probe true）→ token 进 keychain（account `credential:<id>`/`webhook-secret`）、config.json 无 secret（credentials[] 无 token、无 webhookSecret 键）、原子写 600；**回读校验失败/keychain 不可用 → config.json 原样、警告不含 token、继续 file store**。
3. **回归（后端）**：credentials CRUD / webhook rotate 一次性明文 / GET 不回显 / webhook 验签（keychain 路径）行为不变；`shasum -c scripts/test.sh.sha256` OK 且 `bash scripts/test.sh` 全绿（**运行前 6500 空闲**）。
4. **安全**：任何日志/响应/错误 body 不含 token；config.json 无 secret 字段；`ps` 不可见 token（argv 断言）。
5. **E2E 6 条场景**：`npx playwright test` 全绿；失败有截图。
6. **边界**：`e2e/` 不进根 workspaces；不改 `scripts/test.sh`；**允许为对齐新存储后端改既有断言**（逐条列出，**不得删用例/文件**，[DEV-DONE] 列被改断言）：
   - `backend/test/httpSecurity.test.ts:26` `toContain('super-secret-token')` → 改断言 config 不含 secret + keychain 读取正确；
   - `backend/test/cloudDaemon.test.ts:102` `toContain('gh-token')` → 同上；**同文件 :21,110,127 的 `credentials.create(...)` 补 await；:41,63 的 `list()[0]` 改为 `(await list())[0]`；:64 的 `delete(...)` 补 await**（断言语义不变）；
   - `backend/test/webhook.test.ts:239` `expect(typeof config.webhookSecret).toBe('string')` → 改断言 config.json **不含** `webhookSecret` 键 + keychain 的 `webhook-secret` 可验签通过（同文件 226 行 mode 600 断言保留）；
   - **文档口径同步**：README.md（§4 数据存储、§6 安全）+ Manual.tsx（token 存储描述）改为「系统钥匙串（macOS）/600 文件（回退）」，归属见 §2。
   - **测试不得写真实 login.keychain**：单测注入 `{ securityBin, keychainPath }` 用临时钥匙串；可测口径 = 单测跑完 login 钥匙串无 `repo-watch` 新增条目，或 spy 断言未 spawn 真 `/usr/bin/security`。
7. **阶段验收（opencode）**：先停常驻 daemon（6500 空闲）→ `bash scripts/test.sh` PASS → `cd e2e && npx playwright test` PASS；验收后清理临时 REPO_WATCH_HOME。

## 6. 非本阶段范围（禁止）

- 手机 App（已取消）、真机发布、推送通知
- 修改 `scripts/test.sh`

## 7. 协调点

- 双轨并行：pi（钥匙串）+ codebuddy（E2E）；契约交汇点：TokenStore 行为不变（E2E 走真实后端验证）。
- 各轨完成后发 `[DEV-DONE]` 给 codex 独立 3 连 PASS；双轨过审后 opencode 统一验收。
