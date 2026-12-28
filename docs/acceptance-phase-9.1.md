# Repo Watch — Phase 9.1 阶段验收记录（GitHub Star 提示 + Manual 口径修正）

> 执行者：opencode（协调者）
> 时间：2026-12-28
> 审核：Phase 9.1 spec v1 + codebuddy 代码均已 3 连 PASS

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲 | ✅ 空闲 |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ OK |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（frontend 17 文件 94 用例、backend 117、shared） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 产物含 Star 提示标记 | ✅ 「喜欢 Repo Watch」/`repo-watch-star-dismissed`/`star-prompt` 在 bundle |
| 6 | Manual 口径 | ✅ 「系统钥匙串（macOS）」「tokens.json」在 bundle |
| 7 | 边界 | ✅ 未改 backend/shared/scripts（codex 已核 find -newermt 空） |

## 结论
Phase 9.1 验收通过。右下角 GitHub Star 提示上线（可关闭记忆），Manual 回退口径与实现一致。
