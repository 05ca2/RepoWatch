# Repo Watch — Phase 7 阶段验收记录（Webhook 接收端点）

> 执行者：opencode（协调者）
> 时间：2026-12-26
> 审核：Phase 7 spec v3 + 轨道 A（pi）+ 轨道 B（codebuddy）+ 品牌图标小任务，均已 3 连 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ OK |
| 2 | 6500 端口空闲 | ✅ 空闲 |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 99 / frontend 78 / shared 3；build 含 brand.png） |
| 4 | 未配置密钥 → webhook 403 | ✅ HTTP 403 |
| 5 | rotate（同源 Origin）→ 201 一次性明文，config 不回显 | ✅ 64 位密钥；config `secretConfigured:true` 无明文 |
| 6 | 正确签名 push webhook（**无 Origin**，webhook 路由豁免）→ 200 | ✅ HTTP 200 |
| 7 | 错误签名 → 401 | ✅ HTTP 401 |
| 8 | ping（正确签名）→ 200 不入库 | ✅ HTTP 200 |
| 9 | 非 webhook POST 无 Origin → 403（Host/Origin 防护未放宽） | ✅ HTTP 403 |
| 10 | 品牌图标 | ✅ Sidebar `<img>` 替换 `<Activity>`，brand.png（与用户 PNG sha256 一致）已进产物 |

## 附注
- curl 直接 POST 非 webhook 路由（如 rotate）不带 Origin 会 403 —— 属预期安全行为，前端同源浏览器自动带 Origin 可正常调用。
- 未注册仓库（test/foo）的 webhook 事件返回 200 不入库 —— 符合 spec「未匹配仓库 200 不入库」。
- 部署前提：公网隧道只暴露 /api/webhooks/github|gitlab 两路径；本服务仍只绑 127.0.0.1。
- §3.2c 遗留（非阻塞）：application/x-www-form-urlencoded 无 parser 命中返回 415，建议下版 spec 措辞「400（无 parser 命中时 415）」。

## 结论
Phase 7 验收通过。按 AGENTS.md 运行控制：继续 Phase 8（手机 App）。
