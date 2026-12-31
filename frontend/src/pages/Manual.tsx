/*
 * 站内用户手册（Phase 6.1 定稿章节，Phase 11 全量更新内容）。
 * 事实来源：仓库根 README.md（开头 + §1–§9）+ 应用当前 UI；README 更新时请同步本页。
 * 9 个章节 h2 文案逐字定稿（docs/specs/repo-watch-phase-6.1.md §4），锚点使用 ASCII slug。
 */
import { useI18n } from '../i18n/LanguageContext';
import { ManualEn } from './ManualEn';
import styles from '../styles/manual.module.css';

const CLI_COMMANDS: Array<{ command: string; args?: string; description: string }> = [
  {
    command: 'repo-watch start',
    description: '启动守护进程（watcher + HTTP），写 pid 锁防多实例，成功后自动打开浏览器',
  },
  {
    command: 'repo-watch start --no-open',
    description: '同上，但不自动打开浏览器',
  },
  {
    command: 'repo-watch stop',
    description: '读 pid 优雅停机（flush 队列、关闭 watcher/db），清理陈旧 pid',
  },
  {
    command: 'repo-watch status',
    description: '输出运行态、pid、端口 6500、各仓库 lastSyncedAt、事件数',
  },
  {
    command: 'repo-watch register',
    args: '<path>',
    description: '注册本地仓库（realpath 规范化）',
  },
  {
    command: 'repo-watch list',
    args: '[--all]',
    description: '列出仓库（--all 含已归档）',
  },
  {
    command: 'repo-watch archive',
    args: '<id>',
    description: '取消监控（软删除，历史事件保留）',
  },
  {
    command: 'repo-watch rebuild',
    description: '从 events.jsonl 幂等重建 SQLite 索引',
  },
];

const STORAGE_FILES: Array<{ file: string; description: string }> = [
  { file: 'events.jsonl', description: '事件原始档案（权威源），只追加，写后 fsync' },
  { file: 'events.db', description: 'SQLite 索引（id UNIQUE），可从 JSONL 完整幂等重建' },
  { file: 'fp-cache.db', description: '文件指纹缓存（rename 关联用）' },
  { file: 'config.json', description: '仓库注册表 + 云端凭据元数据，权限 600，原子写入' },
  { file: 'tokens.json', description: '钥匙串不可用时的 token 回退存储，权限 600，原子写入' },
  { file: 'repo-watch.pid', description: '单实例锁（含 pid 与启动时间）' },
  { file: 'mirrors/', description: '云端仓库本地镜像目录（按需同步）' },
  { file: 'task-logs/', description: '自动化任务运行日志（API 仅返回尾部 ≤2000 字符）' },
];

/** 15 款白名单 CLI 智能体（固定顺序，与 README §5 一致）。 */
const AGENTS: Array<{ id: string; label: string; binary?: string }> = [
  { id: 'pi', label: 'pi' },
  { id: 'codebuddy', label: 'CodeBuddy' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'cursor-agent', label: 'Cursor Agent' },
  { id: 'goose', label: 'Goose' },
  { id: 'grok', label: 'Grok' },
  { id: 'qoder', label: 'Qoder' },
  { id: 'aider', label: 'Aider' },
  { id: 'trae', label: 'Trae', binary: 'traecli' },
  { id: 'zcode', label: 'ZCode' },
  { id: 'copilot', label: 'GitHub Copilot' },
  { id: 'kimi', label: 'Kimi Code' },
];

export function Manual() {
  const { language } = useI18n();
  return language === 'en' ? <ManualEn /> : <ManualZh />;
}

function ManualZh() {
  return (
    <section className={styles.page} data-testid="manual-page" aria-label="用户手册">
      <header className={styles.header}>
        <h1 className={styles.title}>用户手册</h1>
        <p className={styles.lead}>
          Repo Watch（仓库监控平台）v1.0.0 使用说明，内容以仓库根 README 与现有应用界面为准。
        </p>
      </header>

      <section className={styles.chapter} id="manual-intro" aria-labelledby="manual-intro-title">
        <h2 className={styles.chapterTitle} id="manual-intro-title">
          产品简介
        </h2>
        <p>
          监控本地仓库与云端仓库（GitHub / GitLab），记录仓库中发生的所有动作：文件新增 / 修改 /
          删除 / 改名、git commit / push / pull / fetch / merge / branch / tag，以及云端 push / PR /
          Issue 与自动化任务事件。
        </p>
        <p>
          事件在本地以 JSONL 落盘并建立 SQLite 索引，提供本机常驻后端服务与 Web 界面（
          <code>http://127.0.0.1:6500</code>
          ）查看实时事件流、浏览仓库文件、预览与下载文件，并支持云端镜像、Webhook 接收、定时自动化任务
          （内置调度器 + 白名单本地 CLI 智能体）、仓库目录筛选排序、深浅主题与可折叠侧边栏。
        </p>
        <p className={styles.source}>来源：README 开头 + §5</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-requirements"
        aria-labelledby="manual-requirements-title"
      >
        <h2 className={styles.chapterTitle} id="manual-requirements-title">
          环境要求
        </h2>
        <ul className={styles.list}>
          <li>
            Node.js <strong>≥ 20</strong>
          </li>
          <li>npm</li>
        </ul>
        <p className={styles.source}>来源：README §1</p>
      </section>

      <section className={styles.chapter} id="manual-install" aria-labelledby="manual-install-title">
        <h2 className={styles.chapterTitle} id="manual-install-title">
          安装与构建
        </h2>
        <p>
          提供两种下载与安装方式：<strong>Homebrew</strong>（推荐，macOS）与{' '}
          <strong>git clone</strong>（源码方式）。
        </p>
        <p>Homebrew（推荐）：</p>
        <pre className={styles.codeBlock}>
          <code>brew tap 05ca2/tap</code>
          {'\n'}
          <code>brew install repo-watch</code>
          {'\n'}
          <code>repo-watch start</code>
        </pre>
        <p>
          安装后提供 <code>repo-watch</code> 命令，支持全部 CLI 子命令；formula 自动处理{' '}
          <code>node</code> 依赖，数据目录默认 <code>~/.repository-control</code>。
        </p>
        <p>git clone（源码）：</p>
        <pre className={styles.codeBlock}>
          <code>git clone https://github.com/05ca2/RepoWatch.git</code>
          {'\n'}
          <code>cd RepoWatch</code>
          {'\n'}
          <code>npm install</code>
          {'\n'}
          <code>npm run build</code>
          {'\n'}
          <code>npx repo-watch start</code>
        </pre>
        <p>
          服务仅监听 <code>127.0.0.1</code>，端口固定 <strong>6500</strong>；{' '}
          <code>start</code> 成功后自动打开浏览器；首次使用建议先按「快速上手」注册仓库或配置凭据。
        </p>
        <p className={styles.source}>来源：README §2</p>
      </section>

      <section className={styles.chapter} id="manual-cli" aria-labelledby="manual-cli-title">
        <h2 className={styles.chapterTitle} id="manual-cli-title">
          CLI 命令
        </h2>
        <p>
          服务仅监听 <code>127.0.0.1</code>，端口固定 <strong>6500</strong>。共有 7 个子命令
          （<code>--no-open</code> 是 <code>start</code> 的变体）：
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">命令</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {CLI_COMMANDS.map((item) => (
                <tr key={`${item.command} ${item.args ?? ''}`}>
                  <td>
                    <code>{item.command}</code>
                    {item.args ? <span className={styles.args}> {item.args}</span> : null}
                  </td>
                  <td>{item.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          环境变量 <code>REPO_WATCH_HOME</code> 可覆盖数据目录（联调 / 测试隔离用），默认{' '}
          <code>~/.repository-control</code>。
        </p>
        <p className={styles.source}>来源：README §3</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-storage"
        aria-labelledby="manual-storage-title"
      >
        <h2 className={styles.chapterTitle} id="manual-storage-title">
          数据存储
        </h2>
        <p>
          数据目录 <code>~/.repository-control/</code>（目录权限 <strong>700</strong>），包含以下 8
          项文件或目录：
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">文件 / 目录</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {STORAGE_FILES.map((item) => (
                <tr key={item.file}>
                  <td>
                    <code>{item.file}</code>
                  </td>
                  <td>{item.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.source}>来源：README §4</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-features"
        aria-labelledby="manual-features-title"
      >
        <h2 className={styles.chapterTitle} id="manual-features-title">
          功能说明
        </h2>
        <ul className={styles.list}>
          <li>
            <strong>本地 fs 监听</strong>（chokidar）：add / modify / delete / rename（指纹 + inode
            关联）、200ms 去抖、初始基线不重放历史。
          </li>
          <li>
            <strong>git 轮询（30s）</strong>：commit / branch / tag；push 与 fetch 通过
            remote-tracking reflog 的 <code>update by push</code> 区分，merge-base 对齐，checkpoint
            去重。
          </li>
          <li>
            <strong>云端轮询（默认 3min，可调 1 / 3 / 5 / 10 分钟）</strong>：GitHub / GitLab PAT，ETag + 事件 id checkpoint
            去重，限流指数退避（1min → 30min）。
          </li>
          <li>
            <strong>REST API + SSE</strong>：<code>/api/*</code> 全端点，SSE 实时推送与{' '}
            <code>Last-Event-ID</code> 断线补发；生产模式托管 <code>frontend/dist</code> 并支持 SPA
            深链回退。
          </li>
          <li>
            <strong>Web 页面总览</strong>：左侧「概览 <code>/</code>」显示事件统计卡片（总事件 /
            今日 / 文件 / git / 云端 / 仓库数）、仓库列表与 SSE 实时事件流；「仓库目录{' '}
            <code>/repos</code>」显示全部仓库含已归档；「仓库管理 <code>/manage</code>」负责注册 /
            扫描 / 凭据 / Webhook；「仓库详情 <code>/repos/:id</code>」展示事件流筛选、文件树、语法高亮
            预览、下载与 git 历史版本；「用户手册 <code>/manual</code>」即本页。界面支持深色 / 浅色主题
            持久化与侧边栏折叠，右下角 GitHub Star 提示可关闭（3 天后重现）。
          </li>
          <li>
            <strong>仓库目录筛选与排序</strong>：默认<strong>活跃仓库置顶、已归档置底</strong>；三维
            筛选（状态：全部 / 活跃 / 已归档；运行状态：全部 / 运行中 / 已停止 / 异常；类型：全部 /
            本地 / GitHub / GitLab）按 AND 组合且<strong>只显示匹配项</strong>；排序支持默认（活跃优先）、
            首字母顺序（A→Z）、首字母倒序（Z→A）、时间顺序（早→晚）、时间倒序（晚→早），时间按加入时间；
            显示 <code>X / Y 个仓库</code>、重置筛选（保留排序）与无匹配空态；点击名称进入详情页。
          </li>
          <li>
            <strong>云端镜像与文件浏览</strong>：云端仓库展示镜像状态（同步中 / 就绪 / 失败）、同步时间
            与「立即同步」按钮；文件浏览器支持语法高亮预览、下载与按 40 位 SHA 查看 git 历史版本。
          </li>
          <li>
            <strong>自动化总控制台 <code>/automation/console</code></strong>（旧{' '}
            <code>/tasks</code> 重定向至此）：新建 / 编辑任务（名称、目标仓库、智能体、Prompt、5 段 cron
            表达式 + 4 预设 + 下次 3 次执行预览），内置「每日 AI 资讯」模板（支持{' '}
            <code>{'{{date}}'}</code> 当日日期占位符）。任务三态为<strong>已激活 / 未激活 / 已归档</strong>，
            可启用停用、立即运行、归档 / 取消归档、查看运行记录与日志尾部；运行中不可归档（
            <code>409 TASK_RUNNING</code>），已归档任务不可运行（<code>410 TASK_ARCHIVED</code>）；
            重叠到期跳过并记事件，单次超时 30 分钟强杀，停机恢复遗留运行。执行成功后自动{' '}
            <code>git add -A &amp;&amp; git commit</code>（不 push），提交信息为{' '}
            <code>chore(task): &lt;名称&gt; — &lt;YYYY-MM-DD HH:mm&gt;</code>，记录{' '}
            <code>commitHash</code> 并写入 <code>category=task</code> 事件。运行记录每条提供
            「查看详情」链接，进入运行详情页{' '}
            <code>/automation/console/runs/:taskId/:runId</code>（<code>GET /api/tasks/:id/runs/:runId</code>
            ）：集中查看触发方式、起止时间、耗时、退出码、提交与错误，完整日志为文件末尾最多
            200,000 字符（超长显示截断提示），支持复制日志与刷新；运行中的任务可在详情页
            「取消运行」（<code>POST /api/tasks/:id/runs/:runId/cancel</code>），取消后该次运行
            记为失败（<code>CANCELLED_BY_USER</code>）并允许立即再次运行。
          </li>
          <li>
            <strong>实时监测自动化（watch）</strong>：与定时自动化并列，在总控制台通过「定时自动化 /
            实时监测自动化」页签管理。按仓库 + 文件 glob 匹配模式（<code>watchPattern</code>，如{' '}
            <code>meetings/**/*.md</code>）+ 触发动作（<code>watchActions</code>：<code>add</code> /{' '}
            <code>modify</code> / <code>rename</code>，默认 <code>add</code> + <code>modify</code>）+ 智能体 +
            Prompt，在匹配文件事件到达时自动运行（例：仓库放入会议转写文件 → 自动整理成会议纪要）。
            Prompt 支持 <code>{'{{file}}'}</code> / <code>{'{{fileName}}'}</code> / <code>{'{{repo}}'}</code> /{' '}
            <code>{'{{date}}'}</code> 占位符；运行记录触发方式为 <code>watch</code>（实时监测），复用运行详情、
            日志、取消运行、通知与自动 commit，同文件 30 秒冷却去重。全局开关由侧边栏「实时监测自动化」控制。
          </li>
          <li>
            <strong>侧边栏自动化开关与分布</strong>：侧边栏下半部分提供「实时监测自动化」与「定时自动化」两个
            开关（<code>realtimeAutomationEnabled</code> / <code>scheduledAutomationEnabled</code>）以及分布滑块
            （15%–60%，默认 35%，持久化于 <code>repo-watch-sidebar-automation</code>）；折叠态保留紧凑开关。
          </li>
          <li>
            <strong>智能体面板 <code>/automation/agents</code></strong>：实时检测本机 PATH 中的 15
            款白名单 CLI 智能体（只探测不执行、不缓存），展示可执行文件、解析路径与状态，提供「刷新检测」
            与 <code>已检测到 X / N</code> 摘要；创建 / 编辑任务仅能选择已安装智能体，未安装返回{' '}
            <code>422 AGENT_NOT_FOUND</code>。15 款固定顺序：
            <ul className={styles.list}>
              {AGENTS.map((agent) => (
                <li key={agent.id}>
                  <code>{agent.id}</code>（{agent.label}
                  {agent.binary ? `，可执行文件 ${agent.binary}` : ''}）
                </li>
              ))}
            </ul>
            <strong>Qwen Code 已由 Qoder 替换</strong>（不再支持 <code>qwen</code>）；
            <code>trae</code> 的可执行文件为 <code>traecli</code>。
          </li>
          <li>
            <strong>命令面板与全局搜索</strong>：顶栏「打开命令面板」按钮或 <code>⌘K / Ctrl+K</code>
            打开命令面板，跨仓库 / 任务 / 事件搜索（<code>GET /api/search?q=&amp;limit=5</code>，
            250ms 防抖），空查询时提供 7 个页面导航与「切换主题」「折叠 / 展开侧边栏」快捷动作；
            <code>↑ / ↓</code> 选择、<code>Enter</code> 执行、<code>Esc</code> 关闭。
          </li>
          <li>
            <strong>Dashboard 活动趋势</strong>：概览页统计卡下方展示近 7 / 30 / 90 天事件趋势柱、
            活动热力条、事件分类分布（文件 / Git / 云端 / 任务及百分比）与活跃仓库 Top 5（
            <code>GET /api/stats/overview?days=30</code>，纯 CSS 自绘，不引入图表依赖）。
          </li>
          <li>
            <strong>通知中心</strong>：顶栏铃铛显示未读数（超过 99 显示 <code>99+</code>），监听全局
            SSE 自动生成云端事件与任务失败 / 超时 / 跳过通知，支持站内查看 / 全部已读 / 清空，
            并可按需开启浏览器桌面通知；通知与偏好持久化于本机浏览器 localStorage。
          </li>
          <li>
            <strong>设置中心 <code>/settings</code></strong>：外观与布局（主题 / 强调色 / 时间线密度 /
            侧边栏折叠）、通知偏好（浏览器桌面通知 / 云端事件通知 / 任务失败通知与权限状态）、
            快捷键说明、同步区块（同步间隔 1 / 3 / 5 / 10 分钟，默认 3 分钟，云端轮询默认 3 分钟；本地 fs 实时监听与 git 轮询 30s 不受影响，对应{' '}
            <code>GET/PATCH /api/automation/settings</code>）与关于 / 数据目录信息；关键操作另有 Toast 轻提示。
          </li>
          <li>
            <strong>Webhook</strong>：在「仓库管理 → Webhook」查看 GitHub（
            <code>POST /api/webhooks/github</code>）与 GitLab（<code>POST /api/webhooks/gitlab</code>）
            接收地址，生成 / 轮换密钥（仅生成时一次性明文显示），采用 HMAC-SHA256 签名校验；支持
            push / PR / Issue 事件，<code>ping</code> 不入库，未匹配已注册仓库返回 200 且不入库；
            公网隧道只需暴露这两个 webhook 路径。
          </li>
          <li>
            <strong>Webhook 投递历史</strong>：在「仓库管理 → Webhook → 投递历史」查看最近 20 条
            入站投递（<code>GET /api/webhook/deliveries?limit=20</code>），每条记录平台（GitHub /
            GitLab）、事件类型、结果与摘要，共 6 种结果：已接收 / 已忽略 / 未匹配仓库 / 签名无效 /
            请求体无效 / 密钥未配置；可刷新或清空（<code>DELETE /api/webhook/deliveries</code>）。
            记录存于 <code>events.db</code> 的 <code>webhook_deliveries</code> 表（最多保留最新 200 条），
            仅存结果摘要，绝不保存请求体、请求头、签名或密钥。
          </li>
        </ul>
        <p className={styles.source}>来源：README §5 + §6</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-security"
        aria-labelledby="manual-security-title"
      >
        <h2 className={styles.chapterTitle} id="manual-security-title">
          安全说明
        </h2>
        <ul className={styles.list}>
          <li>
            云端 token 与 webhook 密钥优先存于<strong>系统钥匙串（macOS）</strong>；不可用时回退 600 权限{' '}
            <code>tokens.json</code>（兼容读取旧 <code>config.json</code>），绝不进入任何响应、日志、错误
            message 或事件 detail。页面上的 PAT 输入框为密码框，保存后不回显；Webhook 密钥仅生成 /
            轮换时一次性明文返回。
          </li>
          <li>
            服务仅绑定 <code>127.0.0.1</code>；Host 白名单 + 修改类请求强制同源 Origin（
            <code>/api/webhooks/github</code> 与 <code>/api/webhooks/gitlab</code> 两路径豁免，信任锚为
            HMAC-SHA256 签名），防 DNS rebinding 与本机 CSRF。
          </li>
          <li>
            路径穿越防护：拒绝绝对路径、<code>..</code>、<code>\</code>、NUL、<code>-</code>{' '}
            开头、<code>.git/</code> 及符号链接逃逸；git 历史版本走 git tree 校验，ref 仅接受 40 位
            SHA。
          </li>
          <li>
            预览 MIME 白名单（文本一律 <code>text/plain</code>、图片、PDF，禁 SVG），
            <code>nosniff</code> + <code>CSP sandbox</code>；下载走 <code>attachment</code>。
          </li>
          <li>
            云端 API 仅访问官方域（<code>api.github.com</code> / <code>gitlab.com</code>），不跟随重定向。
          </li>
          <li>
            自动化任务仅能调用<strong>白名单 15 款</strong> CLI 智能体，无自定义命令或 shell 入口；
            <code>child_process.spawn</code> 始终 <code>shell: false</code>，prompt 仅作为单个 argv
            元素（位置参数组以 <code>--</code> 终止符隔离）或单个 <code>--flag=&lt;prompt&gt;</code>{' '}
            元素传递，不拆分、不拼接；智能体探测只做 PATH 文件可执行检查（<code>isFile</code> +{' '}
            <code>X_OK</code>），不执行任何 CLI。白名单 CLI 以本机用户权限运行且 prompt 不是沙箱，请只
            调度可信 prompt 与可信仓库。
          </li>
        </ul>
        <p className={styles.source}>来源：README §7</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-testing"
        aria-labelledby="manual-testing-title"
      >
        <h2 className={styles.chapterTitle} id="manual-testing-title">
          测试说明
        </h2>
        <p>
          <code>bash scripts/test.sh</code> 是仓库的<strong>唯一验收入口</strong>，其 SHA-256
          校验和锁定在 <code>scripts/test.sh.sha256</code>，运行前会自校验完整性。
        </p>
        <pre className={styles.codeBlock}>
          <code>bash scripts/test.sh</code>
        </pre>
        <p>
          聚合所有 workspace（shared / backend / frontend）的 lint、typecheck、test、build：
        </p>
        <pre className={styles.codeBlock}>
          <code>npm run ci</code>
        </pre>
        <p>
          E2E 测试共 6 条（页面加载 / 本地仓库注册 / 主题切换 / 用户手册 9 章 / SSE 事件流 / 代码高亮）：
        </p>
        <pre className={styles.codeBlock}>
          <code>cd e2e &amp;&amp; npx playwright test</code>
        </pre>
        <p className={styles.source}>来源：README §8 + §9</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-quickstart"
        aria-labelledby="manual-quickstart-title"
      >
        <h2 className={styles.chapterTitle} id="manual-quickstart-title">
          快速上手
        </h2>
        <ol className={styles.list}>
          <li>
            注册本地仓库：
            <pre className={styles.codeBlock}>
              <code>repo-watch register &lt;本地仓库路径&gt;</code>
            </pre>
          </li>
          <li>
            浏览器打开 <code>http://127.0.0.1:6500</code> 查看事件流 / 文件浏览。
          </li>
          <li>
            云端仓库：在应用「仓库管理」页添加 GitHub / GitLab PAT，token 仅存
            <strong>系统钥匙串（macOS）</strong>；不可用时回退 600 权限 <code>tokens.json</code>
            （兼容读取旧 <code>config.json</code>）。
          </li>
          <li>
            在「仓库目录」可按状态 / 运行状态 / 类型筛选，并切换活跃优先、首字母或加入时间排序，点击
            名称进入仓库详情。
          </li>
          <li>
            在「自动化 → 总控制台」新建任务（选择已安装智能体与模板或自定义 cron / Prompt），保存后可
            立即运行并在运行记录中查看日志尾部与自动提交结果，点「查看详情」进入运行详情页查看完整
            日志、复制 / 刷新，运行中可取消运行；在「智能体面板」查看本机检测结果。
          </li>
          <li>
            在「仓库管理 → Webhook」生成 / 轮换密钥并填写 GitHub / GitLab 的 Webhook 地址与签名密钥，
            在「投递历史」查看每次入站投递的结果并按需清空。
          </li>
          <li>在右上角设置中切换深色 / 浅色主题与强调色，设置会持久化保存。</li>
          <li>
            按 <code>⌘K / Ctrl+K</code> 打开命令面板，搜索仓库、任务或事件并快速跳转；在「设置 →
            通知」中调整站内与浏览器桌面通知偏好。
          </li>
        </ol>

        <h3>本地路径怎么填</h3>
        <ol className={styles.list}>
          <li>
            打开左侧「仓库管理」页，找到「本地仓库」区。
          </li>
          <li>
            在「本地路径」输入框填写要监控的本地仓库<strong>绝对路径</strong>（例如{' '}
            <code>/Users/you/projects/my-repo</code>），然后点「注册本地仓库」。
          </li>
          <li>
            也可以填写一个父目录，点「扫描父目录」批量发现其下所有 git 仓库并注册。
          </li>
          <li>路径必须是已存在的目录，建议是 git 仓库（可同时监控文件变更与 git 历史）。</li>
        </ol>

        <h3>PAT 怎么填</h3>
        <ol className={styles.list}>
          <li>
            在「仓库管理」页的「云端仓库」区，选择平台 <strong>GitHub</strong> 或{' '}
            <strong>GitLab</strong>。
          </li>
          <li>
            获取访问令牌（PAT）：
            <ul className={styles.list}>
              <li>
                GitHub：Settings → Developer settings → Personal access tokens (classic) →
                生成新令牌并勾选 <code>repo</code> 权限。
              </li>
              <li>
                GitLab：Settings → Access Tokens → 新建令牌并勾选 <code>read_api</code> 权限。
              </li>
            </ul>
          </li>
          <li>
            把 PAT 粘贴到「访问令牌（PAT）」输入框（密码框，不会明文显示），点「保存凭据」。
          </li>
          <li>
            保存后点「列出云端仓库」，勾选要监控的云端仓库，再点「添加选中仓库」。
          </li>
        </ol>
        <p>
          PAT 仅存本机<strong>系统钥匙串（macOS）</strong>；不可用时回退 600 权限{' '}
          <code>tokens.json</code>（兼容读取旧 <code>config.json</code>），永不上传，也不会在页面或日志中回显。
        </p>
        <p className={styles.source}>来源：README §3 / §7 + 应用 UI</p>
      </section>
    </section>
  );
}
