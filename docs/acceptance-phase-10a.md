# Repo Watch — Phase 10a 阶段验收记录（云端仓库镜像 + Star 提示 v2）

> 执行者：opencode（协调者）
> 时间：2026-12-29
> 审核：Phase 10a spec v2 连续 3 次 PASS；轨道 A（pi，后端）连续 3 次 PASS（聚合 sha256 `83623e5b…`）；轨道 B（codebuddy，前端）连续 3 次 PASS（聚合 sha256 `9aaabbef…`）

## 退出标准核对

| # | 验收项 | 结果 |
| --- | --- | --- |
| 1 | 6500 端口空闲（停 daemon pid 64555） | ✅ 验收前停掉 64555；验收后重启服务 pid 55829 |
| 2 | `shasum -a 256 -c scripts/test.sh.sha256` | ✅ `scripts/test.sh: OK` |
| 3 | `bash scripts/test.sh` RESULT: PASS | ✅ EXIT=0（backend 19 文件 133 用例、frontend 18 文件 106 用例、shared） |
| 4 | `cd e2e && npx playwright test` | ✅ 6 passed |
| 5 | 镜像创建（真实公开仓注册） | ✅ 注册 `octocat/Hello-World` → `syncing` → `ready`（约 4s），文件树 `README` 可列、预览返回 `Hello World!` |
| 6 | 文件端点（云端仓库） | ✅ `GET /files` 列出文件树；`GET /file?path=README.md` 预览；`GET /file/download` 200 4287B；`GET /file/history?path=package.json&ref=dbedd8b1…` 返回历史版本内容 |
| 7 | 路径安全 | ✅ `../../etc/passwd` → 422；`.git/config` → 422 |
| 8 | 手动同步 | ✅ `POST /mirror/sync`（带 Origin）→ 202；同步后 `lastSyncedAt` 更新、status 回到 `ready` |
| 9 | Star 检测端点 | ✅ 无 PAT → `{"starred":null,"reason":"NO_CREDENTIAL"}`；非法 owner → 400；有 PAT 的 204/404/mock 由单测覆盖 |
| 10 | StarPrompt v2 三态 | ✅ 前端 106 用例覆盖（click 写标记 → focus 进 confirm → yes 检测 true/false/null → done/循环；no/关闭写 dismissed-at + 3 天重现 fake timers；旧键 `repo-watch-star-dismissed=1` 尊重） |
| 11 | 镜像状态 UI | ✅ frontend/test/mirrorStatus.test.tsx 覆盖徽标 + lastSyncedAt + 同步按钮 + syncing/error 提示 |
| 12 | 构建与边界 | ✅ build/typecheck/lint 全过；改动仅 `backend/**`、`frontend/**`、`docs/**`，`scripts/test.sh` 与 `e2e/**` 未动 |

## 真实冒烟摘要

- 现有仓库 `05ca2/repository-control-app` 镜像 `ready`，`lastSyncedAt` 更新；文件树、README 预览、下载、git 历史（历史 sha）全部可用。
- 注册新公开仓 `octocat/Hello-World`：镜像状态 `syncing → ready`，文件树/预览正常；验收后已归档该测试仓库（镜像目录保留于 `~/.repository-control/mirrors/`）。
- Star 检测端点：无 PAT 返回 `NO_CREDENTIAL`，非法字符返回 400，脱敏正常。

## 结论

Phase 10a 验收通过。云端仓库文件预览真实可用（本地镜像 + 5 分钟 pull + 手动同步）；Star 提示升级为三态 + 3 天重现 + PAT 自动检测。
