# Repo Watch — Phase 1F Spec：前端骨架（与 Phase 1 并行的前端轨道）

> 状态：待 codex 审核（需连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 0 总体 spec `docs/specs/repo-watch-phase-0.md`（v5.1）
> 产出方：codebuddy（前端）
> 审核者：codex
> 并行说明：本轨道与 pi 的 Phase 1（后端监控引擎）**并行**，无代码依赖；唯一契约交汇点是 `shared/` 类型包与 Phase 0 的 API 契约。

---

## 1. 本阶段范围

搭建前端骨架：**Vite + React 18 + TypeScript SPA**，完成三个页面的**静态 UI 与路由**，数据全部来自**前端 mock**（不调用任何真实后端端点，因为后端 Phase 2 的 HTTP 尚未实现）。本阶段**不含**与后端的真实联调、不含 SSE 真实连接（用 mock 定时器模拟事件推送）。

## 2. 与 Phase 1（pi）的边界（重要）

- **shared 所有权**：`shared/` 包（类型 + zod schema）**完全由 pi 在 Phase 1 产出**。codebuddy **不得创建或修改 `shared/` 下任何文件**，只能在 pi 产出后**只读引用**（`import`）。
- **shared 包名 / 引用路径**：包名为 `@repo-watch/shared`（npm workspaces 本地包）；`frontend/package.json` 以 `"@repo-watch/shared": "*"` 声明 workspace 依赖，代码经 `import { ... } from "@repo-watch/shared"` 引用。
- **shared 未就绪时**：codebuddy 只能在 `frontend/src/types/` 写**临时类型镜像**（必须与 Phase 0 v5.1 的**完整** EventDetail 一致，含 `fetch` 与 CloudAction），并在镜像文件头标注 `// TEMP-MIRROR: sync with @repo-watch/shared, remove on Phase 3`。
- **不调用**任何 `http://127.0.0.1:6500` 真实端点；所有数据用 `frontend/src/mock/` 假数据 + 假 EventSource（`setInterval` 推送）。
- **不改** `backend/`、不改 `scripts/test.sh`。
- **凭据 UI 安全（写死）**：ReposManage 的 token 输入框即使是 mock，也必须 `type="password"`、**不写入** localStorage/任何持久化状态、**不打印**日志、**不调用**真实 `/api/credentials`；本阶段仅展示"仅存本机，永不上传"的占位提示。

## 3. 交付物清单

```
frontend/
├── package.json            # 依赖含 "@repo-watch/shared": "*"
├── vite.config.ts          # 含 /api proxy → 127.0.0.1:6500, changeOrigin:true（本阶段不生效，Phase 3 用）
├── index.html
└── src/
    ├── main.tsx / App.tsx   # React Router 路由
    ├── types/index.ts       # TEMP-MIRROR 临时类型镜像（与 Phase 0 v5.1 完整 EventDetail 一致）
    ├── viewModel.ts         # RepoSummary = Repository & { lastSyncedAt, watcherState }（见 §4.1）
    ├── mock/
    │   ├── repos.ts         # 假仓库列表
    │   ├── events.ts        # 假事件流（含 file/git/cloud 各 action 示例，含 fetch）
    │   ├── stream.ts        # 假 SSE：setInterval 推送新事件
    │   └── transport.ts     # mock transport：拦截 api client 的请求并返回假数据
    ├── api/client.ts        # fetch 封装（经可注入 transport，本阶段注入 mock transport，不发真实请求）
    ├── pages/
    │   ├── Dashboard.tsx    # 仓库概览卡片 + 最近活动时间线
    │   ├── RepoDetail.tsx   # 事件流（筛选 UI：category/action/时间/搜索 + 分页）+ 文件浏览器
    │   └── ReposManage.tsx  # 添加(本地路径/云端URL)/删除/扫描 仓库的表单 UI
    ├── components/
    │   ├── EventList.tsx / EventItem.tsx
    │   ├── FileTree.tsx / FilePreview.tsx   # 文本/图片/PDF 预览占位（mock 内容）
    │   └── Layout.tsx / StatusBadge.tsx
    └── styles/              # 样式方案自定（建议 CSS Modules 或 Tailwind，二选一并在本阶段统一）
```

### 3.1 无真实请求的可测保证
`api/client.ts` 通过**依赖注入 transport**实现：默认参数为真实 `fetch`，本阶段全局注入 `mock/transport.ts`（返回假数据、不发起网络）。测试用例注入一个 spy transport，断言运行各页面数据加载时**未调用**真实 `fetch` 与 `EventSource`（用 vi.stubGlobal 监控）。
```ts
// api/client.ts 形态约定
export type Transport = (input: RequestInfo, init?: RequestInit) => Promise<Response>;
export function createClient(transport: Transport) { /* ... */ }
```

## 4. UI/交互约定（对接 Phase 0 契约）

- **Dashboard**：卡片列出每个仓库（name/type/lastSyncedAt/watcherState），下方全局最近事件时间线。
- **RepoDetail**：
  - 事件流：按 `seq` 倒序；筛选器 = category（file/git/cloud）+ action + 时间范围 + filePath 子串搜索 + 分页（page/pageSize）；事件项按 action 显示对应 detail 字段（rename 显示 oldPath→newPath，commit 显示 hash/message/±行数等）。
  - SSE 实时：新事件从顶部插入（mock stream 模拟）；显示"上次同步时间"。
  - 文件浏览器：左侧文件树（排除 `.git/`），右侧预览——文本（等宽+占位高亮）、图片、PDF；>50MB 显示"仅可下载"；提供下载按钮。
- **ReposManage**：本地路径输入 + "扫描父目录" 按钮；云端选 platform（GitHub/GitLab）+ 输入 token（占位，提示仅存本机）+ 列出可勾选仓库；列表支持删除（软删除，标注 archived）。
- 全程无需登录；错误态用统一 `{ error: { code, message } }` 展示。

### 4.1 前端视图模型与数据来源

`Repository`（来自 shared / 临时镜像）**不含** `watcherState`。Dashboard 需要状态，故定义前端视图模型：
```ts
// viewModel.ts
type RepoSummary = Repository & {
  lastSyncedAt: string | null;
  watcherState: "running" | "stopped" | "error";
};
```
数据来源（Phase 3 真实联调时）：Dashboard **同时**读取 `GET /api/repos`（列表）与 `GET /api/status`（各仓库 `lastSyncedAt`/`watcherState`），在前端按 `id` 合并为 `RepoSummary[]`。本阶段 mock 直接提供合并后的假 `RepoSummary[]`。

## 5. 技术约定

- 构建：`vite build` 必须过；`typecheck`（tsc --noEmit）、`lint`（eslint）必须通过。
- 测试：`vitest` + React Testing Library，覆盖至少：EventList 渲染不同 action 的事件项、筛选器交互、FileTree 渲染、mock stream 推送插入事件。`passWithNoTests:false`。
- 样式方案在 `frontend/` 内统一（CSS Modules 或 Tailwind，择一并写入 README 注释）。
- 类型在本阶段内以 `frontend/src/types/` 临时镜像交付（`@repo-watch/shared` 若已由 pi 就绪则直接 import）；**切换为从 `@repo-watch/shared` import 是 Phase 3 的硬性检查项**（见 §6）。

## 6. 退出标准（Exit Criteria，可测）

1. `npm run build` / `typecheck` / `lint` 全过；`vitest` 组件测试通过且非空。
2. 三个页面可通过路由访问，UI 完整呈现 §4 的结构。
3. 事件流用 mock 数据正确渲染各 action 类型（含 rename 的 oldPath→newPath、commit 的 detail）。
4. mock stream 模拟的新事件能实时插入事件流顶部。
5. 文件浏览器：树渲染、文本/图片/PDF 预览占位、>50MB 显示"仅可下载"。
6. 类型来源：本阶段允许以 `frontend/src/types/` 临时镜像交付（必须与 Phase 0 v5.1 完整 EventDetail 一致，含 `fetch` 与 CloudAction，并有 `TEMP-MIRROR` 标注）；**Phase 3 联调前必须切换为 `@repo-watch/shared` import**（列入 Phase 3 检查项）。
7. 无真实后端调用是**可测**的：注入 spy transport 的测试断言运行期间**未调用**真实 `fetch`/`EventSource`；且不改 `backend/` 与 `scripts/test.sh`。
8. `bash scripts/test.sh` 全绿（根 `ci` 聚合覆盖 frontend）。

## 7. 非本阶段范围（禁止提前实现）

- 真实 API 联调、真实 SSE 连接（Phase 3，待后端 Phase 2 就绪）
- 文件预览的真实内容获取（Phase 3）
- 云端事件/凭据的真实逻辑（Phase 4）

## 8. 并行协调点

- 若 pi 的 shared 类型与 Phase 0 有偏差，以 **Phase 0 v5.1 契约为准**；分歧提交 opencode 协调，必要时回 codex 复审。
- codebuddy 完成本轨道后，发 `[DEV-DONE]` 给 codex 审核（连续 3 次 PASS），与 pi 的 Phase 1 审核**相互独立**。
