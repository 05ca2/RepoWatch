# Repo Watch — Phase 8W Spec：电脑端网站打磨（替代已取消的手机 App）

> 状态：v2（已吸收 codex 第 1 轮 FAIL 意见），待重新审核（连续 3 次 PASS 后方可 dispatch codebuddy）
> 依据：Phase 6（UI 升级已过审）+ 各轮 codex 审核记录的非阻塞遗留项
> 产出方：codebuddy（前端，单轨）
> 审核者：codex
> 说明：原 Phase 8（手机 App）已按用户指令取消并归档；本阶段编号 8W，专注电脑端网站打磨。
> v2 变更：统计去重现状写对（2 个列表请求→合并为 1 个 includeArchived=1，活跃集合来源与重拉触发写死）；允许改既有断言（列 routing.test.tsx:58）；退出标准 1 断言 5 类 hljs token；高亮 token 配色进 tokens.css 字面量 + 对比度 ≥4.5:1 可测判据；采纳顶栏齿轮靠右/保留 data-testid/仅 text 分支高亮等建议。

---

## 1. 范围

4 个打磨点（纯前端，不改 backend/shared/scripts/test.sh）：

1. **文本/代码预览语法高亮**：目前纯 `<pre>` 等宽显示，无高亮。
2. **brand 重复**：侧边栏 brand（图标+"Repo Watch"）与顶栏 `topbarBrand`（"Repo Watch" 文本）重复。
3. **filePreview 代码块硬编码深色**：`.code` 硬编码深色，切亮色主题不协调。
4. **Dashboard 统计请求去重**：`/api/repos` 与 `/api/repos?includeArchived=1` 两份列表请求合并为一份。

## 2. 交付物

```
frontend/src/
├── components/FilePreview.tsx     # 高亮渲染 + token 化配色
├── components/Layout.tsx          # 顶栏去重（见 §3.2）
├── pages/Dashboard.tsx           # 活跃集合改从同一份 includeArchived=1 数据取
├── hooks/useDashboardStats.ts     # 请求去重（见 §3.4）
├── styles/（filePreview 相关）    # 代码块配色改 token
└── lib/highlight.ts（如需）       # 高亮封装（依赖见 §4）
frontend/test/                      # 相应测试同步
```

## 3. 功能约定

### 3.1 语法高亮
- 预览文本/代码时按扩展名选择语言做**轻量语法高亮**：关键字 / 字符串 / 数字 / 注释 / 函数名 5 类 token（对应 `hljs-keyword`/`hljs-string`/`hljs-number`/`hljs-comment`/`hljs-title`），暗/亮主题各一套配色。
- 高亮仅作用于**展示层**且**仅 `kind === 'text'` 分支**；不改文件内容；无匹配语言时回退纯文本 `<pre>`；image/pdf/too_large 分支不动。
- **保留既有 `data-testid`**：`file-preview-text` / `history-text`（fileBrowser.test.tsx、repoDetail.test.tsx 在用），高亮后 `<pre>` 仍挂同一 testid。
- **依赖（定死）**：新增 `highlight.js`（core + 具名语言子集：typescript/javascript/python/json/bash/css/markdown；装到 frontend workspace：`npm install highlight.js -w frontend`，根 package-lock 可更新）；**不得引入**其他新依赖。highlight.js 纯 JS，浏览器打包安全。
- 渲染安全：高亮后仍为纯文本 + `<span class>`，**不注入 HTML**（highlight.js 自带转义；自写部分必须转义）。

### 3.2 brand 去重
- **方案（定死）**：**顶栏移除 `topbarBrand`（"Repo Watch" 文本）**，品牌只保留在侧边栏；顶栏保留设置入口（齿轮）。
- 移除后 `.topbar` 的布局：`.topbarActions` 加 `margin-left: auto`（或 `.topbar` 改 flex-end），保证齿轮靠右不挤到左边。
- 侧边栏 brand 保持现状（品牌图标 + 文字，折叠态仅图标）。

### 3.3 filePreview 配色 token 化 + 高亮配色
- `.code` 硬编码深色（`#0f172a`/`#e2e8f0`）→ 改用设计 token（`--bg-elevated` 背景、`--text` 前景、`--border` 边框）。
- **高亮 token 配色（定死）**：新增 `--hl-keyword/--hl-string/--hl-number/--hl-comment/--hl-title` 五个变量，**放进 tokens.css 的 `:root` 与 `[data-theme="light"]`**，值为 **hex 字面量**（`#rrggbb`，**禁 var() 链式引用、禁 hsl()、禁 8 位 hex**——theme.test.tsx 对比度解析器只认这些格式）。
- **可测判据**：5 个高亮 token 前景色对 `--bg-elevated` 的对比度，**暗/亮两主题均 ≥ 4.5:1**（在 theme.test.tsx 复用现成 contrastRatio 加断言）。

### 3.4 Dashboard 统计请求去重
- **现状（实测）**：Dashboard 挂载发 **2 个**列表请求——`/api/repos`（useRepos，includeArchived 默认 false）与 `/api/repos?includeArchived=1`（useDashboardStats 的 listRepos(client,true)）。5 张数值卡是 hook 内 Promise.all 算的，**不是**"多张卡各自调"。
- **去重目标（定死）**：每渲染周期 `/api/repos*` 列表请求**总数 == 1**（且带 `includeArchived=1`）。
- **活跃集合来源**：仓库卡片与全局时间线**只展示活跃仓库**（从这份 `includeArchived=1` 数据里 `filter(archived===false)`）；归档数只进 `stat-repos`，**不得**把归档仓库的卡片/时间线放出来（routing.test 现有"默认不展示已归档仓库"语义保持）。
- **重拉触发**：`reload` 按钮 + 挂载重拉；数据 key 改为 `id+archived` 签名（或等价触发方式），写清实现。

## 4. 依赖与边界

- 唯一新依赖：`highlight.js`（core+子集，具名 import）；可更新根 package-lock。
- 不改 backend/、shared/、scripts/test.sh；不删既有测试（frontend 15 文件 79 用例 ≥ 基线，只增不减）。
- 保留既有 9 章手册与所有已过审产物行为不变。

## 5. 退出标准（可测）

1. **高亮**：FilePreview 对样例 `.ts`/`.json`/`.py`（可复用现有 fixtures 或新增）渲染出高亮 span，**断言全部 5 类 token class**（`hljs-keyword`/`hljs-string`/`hljs-number`/`hljs-comment`/`hljs-title`）；未知扩展回退纯文本 `<pre>`；HTML 不注入（样例含 `<script>` 转义）；`file-preview-text`/`history-text` testid 保留。
2. **brand 去重**：顶栏无 "Repo Watch" 文本；侧边栏 brand 仍在（aria-label "Repo Watch 首页"）；三页渲染不破；齿轮靠右——断言 `.topbar` 样式文本含 `margin-left: auto`（`.topbarActions`）或 `justify-content: flex-end`，二选一写清。
3. **配色 token + 对比度**：`.code` 样式引 `var(--…)` 无硬编码 hex（grep 扫描范围 `src/styles/*.module.css`，**排除 tokens.css**——它本身是 hex 字面量来源）；`--hl-*` 五变量在 `:root` 与 `[data-theme="light"]` 均为 hex 字面量（禁 var() 链/hsl/8位hex）；theme.test 断言 5 个 token 前景对 `--bg-elevated` 对比度暗/亮均 ≥ 4.5:1。
4. **统计去重**：fake transport 断言 `calls.filter(c => c.path.startsWith('/api/repos') && !c.path.includes('/events')).length === 1`，且该条含 `includeArchived=1`；6 个数值口径不变；归档仓库卡片/时间线不展示。
5. **构建**：`npm run build`/`typecheck`/`lint` 全过；`bash scripts/test.sh` 全绿（脚本自校验通过）；`find backend shared scripts -type f -newermt "<dispatch 时间>" ! -path "*/node_modules/*" ! -path "*/dist/*"` 为空。
6. **既有测试**：**允许为对齐新口径修改既有断言**（例：`routing.test.tsx:58` 的 `'/api/repos', undefined` → `'/api/repos?includeArchived=1', undefined`），**不得删除用例/测试文件**；用例总数 ≥ 79 + 新增；[DEV-DONE] 里列出被修改的既有断言。
7. **阶段验收（opencode）**：`repo-watch start` 后浏览器三页正常，预览高亮、亮暗主题协调、顶栏无重复品牌、统计正常；验收后停 daemon 释放 6500。

## 6. 非本阶段范围（禁止）

- 手机 App（已取消）、Webhook（已交付）、E2E/钥匙串（Phase 9 待指令）
- 修改 `scripts/test.sh`、backend/shared 改动

## 7. 协调点

- codebuddy 单轨完成，发 `[DEV-DONE]` 给 codex，3 连 PASS 后 opencode 跑 `bash scripts/test.sh` 验收。
- 本阶段完成后电脑端网站打磨收口；Phase 9 等用户指令。
