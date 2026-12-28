# Repo Watch — Phase 9 阶段验收记录（E2E + Token 钥匙串）

> 执行者：opencode（协调者）
> 时间：2026-12-28
> 审核：Phase 9 spec v3 + 轨道 A（pi）+ 轨道 B（codebuddy）均已 3 连 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲 | ✅ 空闲 |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ OK |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 17 文件 117 用例、frontend 89 用例） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed（加载/注册/主题/手册/事件流/高亮） |
| 5 | 钥匙串迁移 / 回退 | ✅ codex 复核：临时钥匙串迁移成功、login.keychain 0 污染；回退 tokens.json + legacy config.json 与 README 一致 |
| 6 | 边界 | ✅ 未改 scripts/test.sh、e2e 不进 workspaces、未删既有测试 |
| 7 | 安全 | ✅ 日志/响应不含 token；config.json 迁移后无 secret；security -i 不经 argv |

## 遗留（已定）
- **Manual.tsx 回退口径**（写 config.json，实际 tokens.json）→ 按决定选 B，并入 Phase 9.1（codebuddy 修正为「系统钥匙串（macOS）；不可用时回退 600 权限 tokens.json（兼容读取旧 config.json）」）。
- 非阻塞：migration.test.ts describe 嵌套可读性；webServer 失败路径遗留 tmp 目录；测试 1 依赖同文件顺序；非 ASCII token 返回 hex（token 为 ASCII 无影响）。

## 结论
Phase 9 验收通过。接下来 Phase 9.1：GitHub star 提示 + Manual 文案修正。
