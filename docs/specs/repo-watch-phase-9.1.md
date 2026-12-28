# Repo Watch — Phase 9.1 Spec：GitHub Star 提示（右下角）+ Manual 回退口径修正

> 状态：待 codex 审核（需连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 9 验收遗留（Manual.tsx 回退口径）+ 用户新需求（右下角推荐 GitHub 仓库）
> 产出方：codebuddy（前端，单轨）
> 审核者：codex

---

## 1. 范围

1. **GitHub Star 提示**：界面**右下角**显示一个可关闭的推荐卡片，推荐用户的 GitHub 仓库 `https://github.com/05ca2/repository-control-app`；点击链接新标签打开仓库页（**说明：网页无法替访客自动点 star**——GitHub 需登录后手动点 Star，故链接打开仓库主页，用户登录后自行点 Star）。
2. **Manual 文案修正**（Phase 9 验收遗留）：`frontend/src/pages/Manual.tsx` 的 token 存储描述从"回退 600 文件（config.json）"改为与 README/实现一致的精确表述：**「系统钥匙串（macOS）；不可用时回退 600 权限 tokens.json（兼容读取旧 config.json）」**。

## 2. 交付物

```
frontend/src/
├── components/StarPrompt.tsx      # 右下角推荐卡片（可关闭，localStorage 记忆）
├── components/Layout.tsx          # 挂载 StarPrompt（所有页面生效）
├── styles/starPrompt.module.css   # 样式（走 Phase 6 token）
└── pages/Manual.tsx               # 回退口径修正
frontend/test/
├── starPrompt.test.tsx            # 新增
└── manual.test.tsx                # 若断言涉及文案则同步
```

## 3. 功能约定

### 3.1 GitHub Star 提示（右下角）
- **位置**：固定在视口**右下角**（`position: fixed; right; bottom`），z-index 足够高但不遮挡设置面板。
- **内容**：小图标（Star 或仓库图标）+ 文案「喜欢 Repo Watch？去 GitHub 给个 ⭐ 吧」+ 链接 `https://github.com/05ca2/repository-control-app`（`target="_blank" rel="noopener noreferrer"`）+ 关闭按钮（`aria-label="关闭"`）。
- **可关闭 + 记忆**：点关闭 → 卡片消失，写 `localStorage` 键 `repo-watch-star-dismissed = "1"`；刷新后不再显示。**不提供"重新显示"入口**（简单；如需可清 localStorage）。
- **样式**：沿用 Phase 6 设计 token（暗/亮主题协调），不引入新依赖。
- **测试标识**：`data-testid="star-prompt"`，链接 `data-testid="star-link"`，关闭按钮 `data-testid="star-close"`。
- **安全**：链接是固定常量 URL（不接受用户输入），`noopener noreferrer`。

### 3.2 Manual 文案修正
- `Manual.tsx` 中 token 存储相关描述改为精确表述（与 README §4/§6 及 pi 实现一致）：
  「系统钥匙串（macOS）；不可用时回退 600 权限 `tokens.json`（兼容读取旧 `config.json`）」。
- 同步检查 `frontend/test/manual.test.tsx` 是否有旧文案断言，如有则更新。

## 4. 约束

- 纯前端，零新依赖；不改 backend/shared/scripts/test.sh。
- 不删既有测试（frontend 现有 89 用例 ≥ 基线，只增不减）；既有断言如需同步可改（不删用例）。
- 沿用 Phase 6 主题 token 与可访问性规范（`aria-label`、`rel=noopener`）。

## 5. 退出标准（可测）

1. **Star 提示渲染**：`star-prompt` 存在于 Dashboard/RepoDetail/ReposManage 三页（挂在 Layout）；文案含「GitHub」与「⭐」；链接 `href="https://github.com/05ca2/repository-control-app"`、`target="_blank"`、`rel` 含 `noopener`。
2. **关闭 + 记忆**：点 `star-close` → 卡片消失且 `localStorage['repo-watch-star-dismissed']="1"`；重建 Provider/重新渲染后不显示。
3. **主题协调**：`starPrompt.module.css` 引 `var(--…)` 无硬编码 hex（grep 断言，排除 tokens.css）。
4. **Manual 修正**：Manual 文案含「系统钥匙串（macOS）」与「tokens.json」且不再含"token 仅存 config.json"旧表述；manual.test 同步通过。
5. **构建**：`npm run build`/`typecheck`/`lint` 全过；`bash scripts/test.sh` 全绿（脚本自校验通过）；`find backend shared scripts -type f -newermt "<dispatch 时间>" ! -path "*/node_modules/*" ! -path "*/dist/*"` 为空。
6. **既有测试**：frontend 用例总数 ≥ 89 + 新增；无删除测试。
7. **阶段验收（opencode）**：`repo-watch start` 后浏览器三页右下角显示 Star 提示、可关闭记忆；Manual 文案正确；验收后停 daemon 释放 6500。

## 6. 非本阶段范围（禁止）

- 自动点 star（技术上不可行，已说明）、其他新功能、Phase 10
- 修改 `scripts/test.sh`

## 7. 协调点

- codebuddy 单轨完成，发 `[DEV-DONE]` 给 codex，3 连 PASS 后 opencode 跑 `bash scripts/test.sh` 验收。
