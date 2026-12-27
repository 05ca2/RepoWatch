# Repo Watch — Phase 8 Spec v2：手机 App（Expo/React Native）+ LAN 访问

> 状态：v2（已吸收 codex 第 1 轮 FAIL 意见【1】–【8】），待重新审核（连续 3 次 PASS 后方可 dispatch pi + codebuddy）
> 依据：Phase 0 v5.1 + Phase 2/4/7（已过审）
> 产出方：pi（后端，轨道 A）+ codebuddy（移动端，轨道 B）——并行
> 审核者：codex
> v2 变更：LAN 未认证请求规则写死（B1）、Host 白名单精确集合（B2）、apiToken 生成/轮换入口（B3）、SSE token 安全细节（B4）、mobile/status 契约（B5）、REPO_WATCH_HOST 校验与回退（B6）、移动端工程边界（不进 workspaces，B7）、退出标准可测化（B8）。

---

## 1. 背景与目标

一期 MVP 只绑 127.0.0.1。二期新增手机 App（Expo/React Native），复用 REST + SSE。**默认安全不放宽**：仅当用户显式开启 LAN（`REPO_WATCH_HOST` 非 loopback **且** 配置 `apiToken`）才允许局域网访问。

## 2. 范围

- **轨道 A（pi，后端）**：LAN 绑定 + Bearer 鉴权 + Host/Origin 防护改造 + apiToken 管理 + `/api/mobile/status`。
- **轨道 B（codebuddy，移动端）**：Expo App（新目录 `mobile/`，**不进根 workspaces**），三页面 + 连接设置。

## 3. 后端契约（轨道 A）

### 3.1 模式与绑定
- 新增配置：`REPO_WATCH_HOST`（env，**仅接受 IPv4 字面量**，默认 `127.0.0.1`）+ `apiToken`（config.json，600，默认**未设置**）。
- **hostMode**：`REPO_WATCH_HOST` 解析为 loopback（127.0.0.1）→ `loopback`；否则 → `lan`。
- **校验与回退**：`REPO_WATCH_HOST` 仅接受 IPv4 字面量或 `0.0.0.0`（不绑 IPv6）；非法值 / 非 loopback 但 `apiToken` 未设置 → **警告（文案不含 token）并回退 `127.0.0.1`**（hostMode=loopback）。

### 3.2 鉴权规则（对 Phase 0 §5.2/§7 的显式修订，写死）
- **「本机请求」判定一律用连接对端地址**（Fastify `request.ip` / `socket.remoteAddress` ∈ `{127.0.0.1, ::1}`），**Host 头只作附加约束、绝不作为信任依据**（客户端可伪造 Host）。
- **loopback 模式（默认）**：行为与今天完全一致——**完全忽略 `Authorization` 头**（不存在"未设 token → 403"），Host 白名单 `127.0.0.1:6500|localhost:6500`、修改类同源 Origin、webhook 两路由验签豁免。
- **lan 模式**（`REPO_WATCH_HOST` 非 loopback 且已设 `apiToken`）：
  - **所有 `/api/*` 路由（除两条 webhook）必须带有效 Bearer**，缺/错 → `401`。**唯一匿名例外**：`GET /api/mobile/status`（对**任意 Host 匿名放行**，只回 `{apiVersion, hostMode}`，无敏感数据——否则手机在 0.0.0.0 模式无法做连接探测）。
  - **对端为 loopback（真本机）的请求在 lan 模式下免 Bearer**（本机 Web UI 继续可用，按 loopback 规则）。
  - **Host 白名单（精确可测）**：未认证（无 Bearer）请求的 Host 允许集合 = `{127.0.0.1:6500, localhost:6500}` ∪ `{有效绑定 IP:6500}`（若 `REPO_WATCH_HOST` 为具体 IP）；**且必须叠加"对端是 loopback"判定**——未认证 + 非 loopback 对端一律 `401`。带有效 Bearer 的请求放行任意 Host。未认证 Host 规则**绝不退化为 `*`**。
  - **Bearer 不替代 webhook 验签**：两条 webhook 路由永远只认签名（带了 Bearer 也不走 Bearer 分支）。
- **token 校验**：`timingSafeEqual` 先比长度；token 不得进入任何日志 / 错误响应 / 事件 detail（测试断言）。

### 3.3 apiToken 管理与 SSE
- **生成/轮换入口（定死）**：`POST /api/mobile/token/rotate`（本机同源可达，过 Phase 0 Origin 规则）→ `{ token: string }`（`randomBytes(32).hex`，**除本次明文响应外任何 GET/响应/日志不回显**）；轮换后旧 token 立即失效；`apiToken` 未设置时无法进入 lan 模式（§3.1 回退 loopback），loopback 模式忽略 Authorization 头（§3.2）。
- **SSE**：仅 `GET /api/events/stream` 接受 query `?token=`（原生 EventSource 不能设头），同时接受 `Authorization: Bearer`；比较都 `timingSafeEqual` 先比长度；缺/错 → `401`；响应加 `Cache-Control: no-store`；**部署提醒**：URL 带 token 仅限内网直连，不得经公网反代暴露该端点。
- **移动端配置**：baseUrl（http/https 校验）+ token；SSE 用 `baseUrl/api/events/stream?token=<token>`。

### 3.4 GET /api/mobile/status（契约定死）
- 匿名例外（无 Bearer）；响应：`{ apiVersion: "1", hostMode: "loopback"|"lan" }`（apiVersion 为固定常量 "1"；hostMode 按 §3.1 判定）。
- 无敏感数据；可用于 App 首屏连接探测。

### 3.5 安全约束（不放宽）
- token 只存 config.json（600）；LAN 模式下路径安全、MIME 白名单、SSRF 白名单、webhook 验签、凭据隔离全部保留。
- **LAN 模式不新增任何 CORS 头**（原生 App 不走浏览器 CORS）。

## 4. 移动端（轨道 B）

### 4.1 工程边界（定死，不进根 workspaces）
- 新目录 `mobile/`，**不加入根 package.json 的 workspaces**（根 `npm run ci` 不拉起 mobile，`scripts/test.sh` 保持绿——test.sh 锁死不可改）。
- **依赖**：`expo`、`react-native`、`expo-router`、`expo-secure-store`、`jest-expo`、`@testing-library/react-native`（体量大，`mobile/` 独立 `package.json` + 独立 lockfile）。
- **测试栈**：`jest-expo`（RN 组件测试不能用 vitest）。
- **验收命令（独立于 test.sh）**：`cd mobile && npm install && npm run typecheck && npm test`；构建验证 `npx expo export --platform ios`（或 `--platform web` 更快，定死 `--platform web` 用于每次验收）。
- **shared 类型**：`import type` only（shared dist 是 CJS，与 Phase 3 同约束）。

### 4.2 页面（三页）
1. **Dashboard**：统计卡片（口径同 Web：pageSize=1 取 total）+ 最近事件时间线（SSE 实时）。
2. **RepoDetail**：事件流（筛选 category/action）+ 文件浏览（列表 + 文本预览；下载/图片/PDF 二期再说，标占位）。
3. **Settings**：baseUrl（http/https 校验 + 错误提示）+ token 输入（存 `expo-secure-store`，**不落明文 AsyncStorage**）+「测试连接」调 `/api/mobile/status` + 生成 token 提示（若后端未设，去 Web 设置页或调 rotate）。

### 4.3 数据层
- fetch 封装带 `Authorization: Bearer`；错误码映射复用 `ApiClientError.code` 约定（`FORBIDDEN`/`UNAUTHORIZED`/`VALIDATION_FAILED`…）。

## 5. 退出标准（可测）

1. **鉴权回归（后端，app.inject 注入 remoteAddress 与 Host，不真起网络）**：loopback 模式（默认）行为与现状一致——**完全忽略 Authorization 头**（带/不带都同现状，无 403）。
2. **lan 模式鉴权（对端判定）**：`REPO_WATCH_HOST=192.168.1.5` + token 后——带有效 Bearer + `Host: 192.168.1.5:6500`（无 Origin）→ 200；错 token → `401`；未带 → `401`；**remoteAddress=127.0.0.1（真本机）→ 免 Bearer 200**；**remoteAddress=192.168.1.9 + Host: 127.0.0.1:6500 + 无 Bearer → `401`**（伪造 Host 无法绕过）；webhook 路由带 Bearer 但错签名 → 仍 `401`（Bearer 不替代验签）。
3. **Host 白名单**：lan 模式 `0.0.0.0` 下——带有效 Bearer 任意 Host → 200；未认证 + 非 loopback 对端 → `401`（确定状态码）。
4. **SSE token**：`?token=` 正确 → 流；错误/缺失 → `401`；header 与 query 均接受；响应含 `Cache-Control: no-store`；日志/错误体不含 token（断言）。
5. **mobile/status**：lan 模式下对**任意 Host 匿名放行**（0.0.0.0 也能探测）→ `{apiVersion:"1", hostMode}` 正确；不泄敏感数据。
6. **回退**：`REPO_WATCH_HOST=not-an-ip` 或 `0.0.0.0` 且未设 token → 警告 + 回退 127.0.0.1（hostMode=loopback）。
7. **token 管理**：rotate → 一次性明文、旧 token 立即失效（401）、除该次响应外任何 GET/日志不回显。
8. **移动端构建**：`cd mobile && npm run typecheck && npm test` 全绿；`npx expo export --platform web` 成功。
9. **移动端组件测试**：Settings 存 secure store、连接测试成功/失败态、错误码文案；Dashboard/RepoDetail mock fetch 渲染。
10. **端到端（opencode 验收）**：后端 lan+token 启动 → 模拟手机请求（Bearer + 非 loopback Host）→ 事件流/文件列表正常；验收后恢复 loopback 并清理。
11. `bash scripts/test.sh` 全绿（脚本自校验通过）；不改 `scripts/test.sh`；backend/shared 改动含测试；前端 Web 套件不删既有测试。

## 6. 非本阶段范围（禁止）

- 真机发布（App Store/Play）、推送通知、离线缓存
- E2E（Phase 9）、钥匙串（Phase 9）
- 修改 `scripts/test.sh`

## 7. 协调点

- 双轨并行：pi 后端（LAN/token/回归）+ codebuddy 移动端（Expo 三页）；契约交汇点：`Authorization: Bearer` + `GET /api/mobile/status` + `POST /api/mobile/token/rotate` + SSE `?token=`。
- 各轨完成后发 `[DEV-DONE]` 给 codex 独立 3 连 PASS；双轨过审后 opencode 统一验收。
