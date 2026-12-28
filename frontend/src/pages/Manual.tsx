/*
 * 站内用户手册（Phase 6.1）。
 * 事实来源：仓库根 README.md（§1–§8）+ 应用现有「仓库管理」页 UI；README 更新时请同步本页。
 * 9 个章节 h2 文案逐字定稿（docs/specs/repo-watch-phase-6.1.md §4），锚点使用 ASCII slug。
 */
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
  { file: 'repo-watch.pid', description: '单实例锁（含 pid 与启动时间）' },
];

export function Manual() {
  return (
    <section className={styles.page} data-testid="manual-page" aria-label="用户手册">
      <header className={styles.header}>
        <h1 className={styles.title}>用户手册</h1>
        <p className={styles.lead}>
          Repo Watch（仓库监控平台）使用说明，内容以仓库根 README 与现有应用界面为准。
        </p>
      </header>

      <section className={styles.chapter} id="manual-intro" aria-labelledby="manual-intro-title">
        <h2 className={styles.chapterTitle} id="manual-intro-title">
          产品简介
        </h2>
        <p>
          监控本地仓库与云端仓库（GitHub / GitLab），记录仓库中发生的所有动作：文件新增 / 修改 /
          删除 / 改名、git commit / push / branch / tag / fetch，以及云端 push / PR / Issue 事件。
        </p>
        <p>
          事件在本地以 JSONL 落盘并建立 SQLite 索引，提供本机常驻后端服务与 Web 界面（
          <code>http://127.0.0.1:6500</code>
          ）查看事件流、浏览仓库文件、预览与下载文件。
        </p>
        <p className={styles.source}>来源：README 开头</p>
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
        <pre className={styles.codeBlock}>
          <code>npm install</code>
          {'\n'}
          <code>npm run build</code>
        </pre>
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
          数据目录 <code>~/.repository-control/</code>（目录权限 <strong>700</strong>），包含以下 5
          个文件：
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">文件</th>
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
            <strong>云端轮询（5min）</strong>：GitHub / GitLab PAT，ETag + 事件 id checkpoint
            去重，限流指数退避（1min → 30min）。
          </li>
          <li>
            <strong>REST API + SSE</strong>：<code>/api/*</code> 全端点，SSE 实时推送与{' '}
            <code>Last-Event-ID</code> 断线补发；生产模式托管 <code>frontend/dist</code> 并支持 SPA
            深链回退。
          </li>
        </ul>
        <p className={styles.source}>来源：README §5</p>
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
            云端 token 与 webhook 密钥仅存于<strong>系统钥匙串（macOS）</strong>；不可用时回退 600 权限{' '}
            <code>tokens.json</code>（兼容读取旧 <code>config.json</code>），绝不进入任何响应、日志、错误
            message 或事件 detail。页面上的 PAT 输入框为密码框，保存后不回显。
          </li>
          <li>
            服务仅绑定 <code>127.0.0.1</code>；Host 白名单 + 修改类请求强制同源 Origin，防 DNS
            rebinding 与本机 CSRF。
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
        </ul>
        <p className={styles.source}>来源：README §6</p>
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
        <p className={styles.source}>来源：README §7 + §8</p>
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
        <p className={styles.source}>来源：README §3 / §6 + 应用 UI</p>
      </section>
    </section>
  );
}
