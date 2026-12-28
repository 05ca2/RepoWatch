# Repo Watch（仓库监控平台）

监控本地仓库与云端仓库（GitHub / GitLab），记录仓库中发生的所有动作：文件新增/修改/删除/改名、git commit / push / branch / tag / fetch，以及云端 push / PR / Issue 事件。事件在本地以 JSONL 落盘并建立 SQLite 索引，提供本机常驻后端服务与 Web 界面（http://127.0.0.1:6500）查看事件流、浏览仓库文件、预览与下载文件。

## 1. 环境要求

- Node.js **≥ 20**
- npm

## 2. 安装与构建

```bash
npm install
npm run build
```

## 3. CLI 命令

服务仅监听 `127.0.0.1`，端口固定 **6500**。`start` 成功后会自动打开浏览器。

| 命令 | 说明 |
| --- | --- |
| `repo-watch start` | 启动守护进程（watcher + HTTP），写 pid 锁防多实例，成功后自动打开浏览器 |
| `repo-watch start --no-open` | 同上，但**不**自动打开浏览器 |
| `repo-watch stop` | 读 pid 优雅停机（flush 队列、关闭 watcher/db），清理陈旧 pid |
| `repo-watch status` | 输出运行态、pid、端口 6500、各仓库 `lastSyncedAt`、事件数 |
| `repo-watch register <path>` | 注册本地仓库（realpath 规范化） |
| `repo-watch list [--all]` | 列出仓库（`--all` 含已归档） |
| `repo-watch archive <id>` | 取消监控（软删除，历史事件保留） |
| `repo-watch rebuild` | 从 `events.jsonl` 幂等重建 SQLite 索引 |

环境变量 **`REPO_WATCH_HOME`** 可覆盖数据目录（联调/测试隔离用），默认 `~/.repository-control`。

## 4. 数据存储

`~/.repository-control/`（目录权限 **700**）：

| 文件 | 说明 |
| --- | --- |
| `events.jsonl` | 事件原始档案（权威源），只追加，写后 fsync |
| `events.db` | SQLite 索引（`id` UNIQUE），可从 JSONL 完整幂等重建 |
| `fp-cache.db` | 文件指纹缓存（rename 关联用） |
| `config.json` | 仓库注册表 + 凭据元数据（迁移成功后不含 token），权限 **600**，原子写入 |
| `tokens.json` | 钥匙串不可用时的 token 回退存储，权限 **600**，原子写入 |
| `repo-watch.pid` | 单实例锁（含 pid 与启动时间） |

## 5. 功能

- **本地 fs 监听**（chokidar）：add / modify / delete / rename（指纹 + inode 关联）、200ms 去抖、初始基线不重放历史。
- **git 轮询（30s）**：commit / branch / tag；push 与 fetch 通过 remote-tracking reflog 的 `update by push` 区分，merge-base 对齐，checkpoint 去重。
- **云端轮询（5min）**：GitHub / GitLab PAT，ETag + 事件 id checkpoint 去重，限流指数退避（1min → 30min）。
- **REST API + SSE**：`/api/*` 全端点，SSE 实时推送与 `Last-Event-ID` 断线补发；生产模式托管 `frontend/dist` 并支持 SPA 深链回退。

## 6. 安全

- 云端 token 与 webhook 密钥优先存于**系统钥匙串（macOS）**（`security -i` 经 stdin 传值，不进入进程参数）。迁移成功时 `config.json` 不含任何 secret；若钥匙串不可用或迁移跳过，旧 token 暂留 `config.json`（**600**），新 token 写入 `tokens.json`（**600**，原子写入）。token 绝不进入任何响应、日志、错误 message 或事件 detail。
- 服务仅绑定 **`127.0.0.1`**；Host 白名单 + 修改类请求强制同源 Origin，防 DNS rebinding 与本机 CSRF。
- 路径穿越防护：拒绝绝对路径、`..`、`\`、NUL、`-` 开头、`.git/` 及符号链接逃逸；git 历史版本走 git tree 校验，ref 仅接受 40 位 SHA。
- 预览 MIME 白名单（文本一律 `text/plain`、图片、PDF，禁 SVG），`nosniff` + `CSP sandbox`；下载走 `attachment`。
- 云端 API 仅访问官方域（api.github.com / gitlab.com），不跟随重定向。

## 7. 固定测试脚本（唯一验收入口）

```bash
bash scripts/test.sh
```

该脚本是仓库的**唯一验收入口**，其 SHA-256 校验和锁定在 `scripts/test.sh.sha256`；运行前会自校验完整性。**任何代理不得修改 `scripts/test.sh`**；仅当用户本人明确要求时才可修改，且修改后必须重新生成校验和：

```bash
shasum -a 256 scripts/test.sh > scripts/test.sh.sha256
```

## 8. 测试

```bash
npm run ci
```

聚合所有 workspace（shared / backend / frontend）的 lint、typecheck、test、build。
