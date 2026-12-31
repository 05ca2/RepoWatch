# 多代理协作工作流（本仓库唯一工作流定义）

本仓库采用四代理协作流水线。**任何代理在开始工作前必须先阅读本文件并严格遵守角色边界。**

## 角色与职责

| 代理 | 位置 | 职责 | 禁止事项 |
| --- | --- | --- | --- |
| **opencode** | 左侧主窗格（协调者） | 需求拆解、产出 spec/plan（须先过 codex 审核）、分阶段派发任务、每阶段结束运行固定测试脚本验收 | 不直接写业务代码 |
| **pi** | 右下窗格 | **后端开发**，只负责服务端/接口/数据层代码 | 不动前端代码、不改测试脚本 |
| **codebuddy** | 另一标签页 | **前端开发**，只负责 UI/页面/客户端代码 | 不动后端代码、不改测试脚本 |
| **codex** | 右上窗格 | **审核者**，审核 pi 和 codebuddy 的产出 | 不直接修改代码，只出审核意见 |

## 分阶段开发（强制）

开发必须**分为多个阶段（Phase）**进行，不得一次性做完整个需求。每个 Phase 有明确范围、独立可验收。典型划分（可按任务调整）：

- **Phase 0**：总体 spec / plan（含领域模型、接口约定、阶段划分）
- **Phase 1..N**：按功能切片（如：后端监控引擎 → 后端 API → 前端界面 → 云端集成 …）

**每个阶段结束都必须过 codex 审核，连续 3 次 PASS 才进入下一阶段。** 一个阶段没过审，不允许开始写下一阶段的代码。

**并行轨道（允许）**：当两个阶段/轨道之间**无代码依赖**时，opencode 可在 spec 中显式声明并行，让 pi（后端）与 codebuddy（前端）同时开发。典型例子：后端 Phase 1（监控引擎，纯后端）与前端 UI 骨架（仅依赖 `shared/` 类型 + mock API，不依赖后端 HTTP 实现）可并行。前提：
- opencode 在 spec 中明确划出并行轨道、各自范围与**唯一的契约交汇点**（如 shared 类型与 API 契约）；
- 前端在并行轨道中**只写 UI 与类型，用 mock 数据/接口**，不调用未实现的后端真实端点；
- 每个并行轨道**独立过 codex 3 连 PASS**，各自验收，互不放行。

## 流水线（每个阶段必须走完）

1. **opencode 出 spec/plan → 先送 codex 审核**
   - 在 `docs/specs/<任务名>.md`（以及每阶段的 `docs/specs/<任务名>-phase-N.md`）写明：目标、验收标准、前后端分工边界、接口约定。
   - **spec/plan 本身也要先发邮件给 codex 审核**（subject `[REVIEW]`），拿到 PASS 后才允许 dispatch 开发；FAIL 则按意见改 spec 重审。
   - spec 过审后，通过 Orca 邮件把该阶段任务分别 dispatch 给 pi（后端部分）和 codebuddy（前端部分）。

2. **pi / codebuddy 开发**
   - 只改自己职责范围内、**当前阶段范围内**的代码。
   - 完成后**不得直接宣布完成**，必须通过 Orca 邮件把变更说明（改了哪些文件、如何自测）发给 codex 请求审核（subject `[DEV-DONE]`）。

3. **codex 审核（每个产物连续 3 次 PASS 才算通过）**
   - 审核对象：opencode 的 spec/plan、pi 的代码、codebuddy 的代码 —— **三类产物都要审，每个都需连续 3 次 PASS**。
   - 审核维度：是否符合 spec、代码质量、前后端接口一致性、安全性。
   - 结论只能是 `PASS` 或 `FAIL` + 具体修改意见。
   - `FAIL` 则把意见回给对应产出方修复，修复后重新提交审核；**中途任何一次 FAIL 则该产物的连续计数清零重算**。
   - 某产物第 3 次连续 PASS 后，把结果回给 opencode。

4. **opencode 阶段验收**
   - 收到本阶段所有产物的 3 连续 PASS 后，运行固定测试脚本验证：
     ```bash
     bash scripts/test.sh
     ```
   - 测试脚本运行前会自动校验自身完整性（见下文锁定机制）。
   - 通过后该阶段才算完成，opencode 才出下一阶段的 spec（再走第 1 步）。
   - 所有阶段完成后，整体交付。

## 测试脚本锁定机制（重要）

- 固定测试脚本为 `scripts/test.sh`，其 SHA-256 校验和记录在 `scripts/test.sh.sha256`。
- **任何代理（包括 pi、codebuddy、codex）都不得修改 `scripts/test.sh`。**
- opencode 每次运行前必须先校验：`shasum -a 256 -c scripts/test.sh.sha256`，校验失败立即停止并报告用户。
- 只有**用户本人明确要求**修改测试脚本时，opencode 才可修改，且修改后必须重新生成校验和：`shasum -a 256 scripts/test.sh > scripts/test.sh.sha256`，并在 commit message 中说明原因。

## 运行控制（用户指令）

- **权限申请审批**：任何 agent 发起权限申请时，opencode 审阅其是否符合该 agent 的职责边界；合理则通过并授予权限，越权（如 pi 申请改前端、任何 agent 申请改 `scripts/test.sh`）一律拒绝。**（2026-12-27 用户指令）opencode 需实时审批 codex 的权限申请——发现待批弹窗立即处理，不等用户提示。**
- **阶段停止**：~~完成 Phase 1 后停止~~（已被用户后续指令覆盖）**连续开发直至 Phase 5 结束**，每个 Phase 仍须走完整流水线（spec 过审→开发→codex 3 连 PASS→opencode 测试验收），不得跳过审核直接推进。**（2026-12-25 新指令覆盖）二段开发：Phase 6（Web 颜值+个性化）结束后停止开发，等待用户进一步指令。（2026-12-26 用户确认）Phase 6.1（站内用户手册）纳入本轮开发，Phase 6 完成后执行；Phase 7/8/9 仍待用户指令。（2026-12-26 用户再指令）**「要提交 git，并继续开发」：已 commit（ec10808）；继续按二段计划推进 Phase 7（Webhook）→ Phase 8（手机 App）→ Phase 9（E2E+钥匙串），每阶段仍走完整流水线。（2026-12-26 用户再指令）**取消 Phase 8（手机 App），专注做好电脑端本地端口网站；Phase 9 待用户指令。**
- **每轮开发结束必须同步更新 Release、README、站内用户手册**（**2026-12-31 用户指令**）：每个 Phase/每轮开发交付时（opencode 阶段验收通过、commit+push 之后），必须：
  1. 更新 GitHub Release（`gh release edit`/`gh release create`）：同步本轮新功能、端点、变更与验证结论（版本号按 spec/用户约定，不擅自升级；若版本不变则更新现有 Release 说明）；
  2. 更新 `README.md`：补充/同步本轮用户可见功能、端点、边界说明，保持 `backend/test/readme.test.ts` 必含字符串与既有章节；
  3. 更新站内用户手册 `frontend/src/pages/Manual.tsx`：保持 9 个 h2 逐字与顺序、锚点、单 h1、无 `<main>` 及 `manual.test.tsx`/e2e 手册断言通过；
  4. 验收文档 `docs/acceptance-phase-N.md` 中记录 Release 更新结果。
  该项与「不升版本/不打 tag」不冲突：按当前版本更新 Release 说明；仅当用户明确要求升版本时才新建 tag/Release。

## 通信方式

- 代理间一律通过 Orca 邮件沟通（`orca orchestration send`），不得直接往对方终端打字。
- 邮件 subject 统一前缀：`[SPEC]` / `[DEV-DONE]` / `[REVIEW]` / `[REVIEW-PASS]` / `[REVIEW-FAIL]` / `[DONE]`。
