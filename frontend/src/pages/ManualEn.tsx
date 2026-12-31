/*
 * English in-app user manual (Phase 14).
 * Mirrors the 9 chapters, anchors and structure of Manual.tsx in natural English.
 */
import styles from '../styles/manual.module.css';

const CLI_COMMANDS: Array<{ command: string; args?: string; description: string }> = [
  {
    command: 'repo-watch start',
    description: 'Start the daemon (watcher + HTTP), write a pid lock to prevent multiple instances, and open the browser',
  },
  {
    command: 'repo-watch start --no-open',
    description: 'Same as above without opening the browser',
  },
  {
    command: 'repo-watch stop',
    description: 'Gracefully stop via pid (flush queues, close watchers/db) and clean up stale pid',
  },
  {
    command: 'repo-watch status',
    description: 'Print runtime state, pid, port 6500, lastSyncedAt per repo and event count',
  },
  {
    command: 'repo-watch register',
    args: '<path>',
    description: 'Register a local repository (realpath normalization)',
  },
  {
    command: 'repo-watch list',
    args: '[--all]',
    description: 'List repositories (--all includes archived)',
  },
  {
    command: 'repo-watch archive',
    args: '<id>',
    description: 'Stop monitoring (soft delete; historical events are preserved)',
  },
  {
    command: 'repo-watch rebuild',
    description: 'Idempotently rebuild the SQLite index from events.jsonl',
  },
];

const STORAGE_FILES: Array<{ file: string; description: string }> = [
  { file: 'events.jsonl', description: 'Raw event archive (authoritative source), append-only with fsync' },
  { file: 'events.db', description: 'SQLite index (unique id), fully and idempotently rebuildable from JSONL' },
  { file: 'fp-cache.db', description: 'File fingerprint cache (used for rename correlation)' },
  { file: 'config.json', description: 'Repository registry + cloud credential metadata, mode 600, atomic writes' },
  { file: 'tokens.json', description: 'Fallback token storage when the keychain is unavailable, mode 600, atomic writes' },
  { file: 'repo-watch.pid', description: 'Single-instance lock (pid and start time)' },
  { file: 'mirrors/', description: 'Local mirror directories for cloud repositories (synced on demand)' },
  { file: 'task-logs/', description: 'Automation task run logs (console API returns tail <= 2000 characters; run details return up to 200,000)' },
];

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

export function ManualEn() {
  return (
    <section className={styles.page} data-testid="manual-page" aria-label="User Manual">
      <header className={styles.header}>
        <h1 className={styles.title}>User Manual</h1>
        <p className={styles.lead}>
          Repo Watch (Repository Control App) v1.0.0 user guide, based on the root README and the current app UI.
        </p>
      </header>

      <section className={styles.chapter} id="manual-intro" aria-labelledby="manual-intro-title">
        <h2 className={styles.chapterTitle} id="manual-intro-title">
          Product Overview
        </h2>
        <p>
          Monitor local and cloud repositories (GitHub / GitLab) and record every action: file add / modify /
          delete / rename, git commit / push / pull / fetch / merge / branch / tag, cloud push / PR / Issue,
          and automation task events.
        </p>
        <p>
          Events are persisted locally as JSONL with a SQLite index. A resident local backend and Web UI at{' '}
          <code>http://127.0.0.1:6500</code> provide a real-time event stream, file browsing, preview and
          downloads, cloud mirrors, Webhook ingestion, scheduled automation (built-in scheduler plus a
          whitelist of local CLI agents), repository catalog filtering/sorting, light/dark themes, a
          collapsible sidebar, and Chinese / English language switching.
        </p>
        <p className={styles.source}>Source: README introduction + Section 5</p>
      </section>

      <section
        className={styles.chapter}
        id="manual-requirements"
        aria-labelledby="manual-requirements-title"
      >
        <h2 className={styles.chapterTitle} id="manual-requirements-title">
          Requirements
        </h2>
        <ul className={styles.list}>
          <li>
            Node.js <strong>&ge; 20</strong>
          </li>
          <li>npm</li>
        </ul>
        <p className={styles.source}>Source: README Section 1</p>
      </section>

      <section className={styles.chapter} id="manual-install" aria-labelledby="manual-install-title">
        <h2 className={styles.chapterTitle} id="manual-install-title">
          Installation &amp; Build
        </h2>
        <p>
          Two download and installation options: <strong>Homebrew</strong> (recommended, macOS) or{' '}
          <strong>git clone</strong> (from source).
        </p>
        <p>Homebrew (recommended):</p>
        <pre className={styles.codeBlock}>
          <code>brew tap 05ca2/tap</code>
          {'\n'}
          <code>brew install repo-watch</code>
          {'\n'}
          <code>repo-watch start</code>
        </pre>
        <p>
          This installs the <code>repo-watch</code> command with all CLI subcommands; the formula handles
          the <code>node</code> dependency, and the default data directory is{' '}
          <code>~/.repository-control</code>.
        </p>
        <p>git clone (from source):</p>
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
          The service binds only to <code>127.0.0.1</code>, port <strong>6500</strong>;{' '}
          <code>start</code> opens the browser automatically. For the first run, follow Quick Start to
          register a repository or add credentials.
        </p>
        <p className={styles.source}>Source: README Section 2</p>
      </section>

      <section className={styles.chapter} id="manual-cli" aria-labelledby="manual-cli-title">
        <h2 className={styles.chapterTitle} id="manual-cli-title">
          CLI Commands
        </h2>
        <p>
          The service listens only on <code>127.0.0.1</code>, port <strong>6500</strong>. There are 7
          subcommands (<code>--no-open</code> is a variant of <code>start</code>):
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Command</th>
                <th scope="col">Description</th>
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
          The environment variable <code>REPO_WATCH_HOME</code> overrides the data directory (for testing
          isolation); the default is <code>~/.repository-control</code>.
        </p>
        <p className={styles.source}>Source: README Section 3</p>
      </section>

      <section className={styles.chapter} id="manual-storage" aria-labelledby="manual-storage-title">
        <h2 className={styles.chapterTitle} id="manual-storage-title">
          Data Storage
        </h2>
        <p>
          The data directory <code>~/.repository-control/</code> (mode <strong>700</strong>) contains these 8
          files / directories:
        </p>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">File / Directory</th>
                <th scope="col">Description</th>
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
        <p className={styles.source}>Source: README Section 4</p>
      </section>

      <section className={styles.chapter} id="manual-features" aria-labelledby="manual-features-title">
        <h2 className={styles.chapterTitle} id="manual-features-title">
          Features
        </h2>
        <ul className={styles.list}>
          <li>
            <strong>Local fs watching</strong> (chokidar): add / modify / delete / rename (fingerprint + inode
            correlation), 200ms debounce, initial baseline does not replay history.
          </li>
          <li>
            <strong>git polling (30s)</strong>: commit / branch / tag; push vs fetch distinguished by the
            remote-tracking reflog <code>update by push</code>, merge-base alignment and checkpoint dedupe.
          </li>
          <li>
            <strong>Cloud polling (3min by default, adjustable to 1min / 3min / 5min / 10min)</strong>: GitHub / GitLab PAT, ETag + event id checkpoint dedupe,
            exponential backoff on rate limits (1min → 30min).
          </li>
          <li>
            <strong>REST API + SSE</strong>: all <code>/api/*</code> endpoints, SSE real-time push with{' '}
            <code>Last-Event-ID</code> reconnect replay; production serves <code>frontend/dist</code> with SPA
            deep-link fallback.
          </li>
          <li>
            <strong>Web overview</strong>: sidebar "Overview <code>/</code>" shows event stat cards (total /
            today / file / git / cloud / repos), repository list and SSE live event stream; "Repositories{' '}
            <code>/repos</code>" lists all repos including archived; "Manage <code>/manage</code>" handles
            registration / scanning / credentials / Webhook; "Repository Details <code>/repos/:id</code>"
            shows filtered event stream, file tree, syntax-highlighted preview, download and git history;
            "User Manual <code>/manual</code>" is this page. Supports light/dark theme persistence and
            collapsible sidebar, plus a dismissible GitHub Star hint (returns after 3 days).
          </li>
          <li>
            <strong>Repository catalog filters &amp; sorting</strong>: <strong>active repos first, archived
            last by default</strong>; three filters (status: all / active / archived; runtime state: all /
            running / stopped / error; type: all / local / GitHub / GitLab) combined with AND and{' '}
            <strong>showing only matches</strong>; sorting by default (active first), name A→Z, name Z→A,
            time ascending (oldest first), time descending (newest first) by registration time; shows{' '}
            <code>X / Y repositories</code>, reset filters (keeps sorting) and a no-match empty state; click a
            name for details.
          </li>
          <li>
            <strong>Cloud mirrors &amp; file browsing</strong>: cloud repos show mirror status (syncing /
            ready / error), sync time and a "Sync now" button; the file browser supports highlighted preview,
            download and git history by 40-character SHA.
          </li>
          <li>
            <strong>Automation Console <code>/automation/console</code></strong> (old <code>/tasks</code>{' '}
            redirects here): create / edit tasks (name, target repo, agent, Prompt, 5-field cron expression +
            4 presets + preview of the next 3 runs), built-in "Daily AI News" template (supports{' '}
            <code>{'{{date}}'}</code> placeholder). Task states are <strong>Active / Inactive / Archived</strong>;
            enable/disable, run now, archive / unarchive, view run history and log tail. A running task cannot
            be archived (<code>409 TASK_RUNNING</code>), an archived task cannot run (
            <code>410 TASK_ARCHIVED</code>); overlapping scheduled runs are skipped with an event, single runs
            time out after 30 minutes with forced termination, and orphaned runs are recovered on restart. On
            success (exit 0) the app automatically runs <code>git add -A &amp;&amp; git commit</code> (no
            push) with message <code>chore(task): &lt;name&gt; — &lt;YYYY-MM-DD HH:mm&gt;</code>, records{' '}
            <code>commitHash</code> and writes a <code>category=task</code> event. Each run in history has a
            "View details" link to the <strong>Run Details</strong> page{' '}
            <code>/automation/console/runs/:taskId/:runId</code> (
            <code>GET /api/tasks/:id/runs/:runId</code>) showing trigger, start/end time, duration, exit
            code, commit and error. Logs show up to the last 200,000 characters with a truncation notice;
            copy logs and refresh are supported. While a run is running, "Cancel Run" (
            <code>POST /api/tasks/:id/runs/:runId/cancel</code>) terminates it and marks it failed with{' '}
            <code>CANCELLED_BY_USER</code>; running the task again immediately is allowed afterwards.
          </li>
          <li>
            <strong>Realtime Watch Automation (watch)</strong>: listed alongside scheduled automations via
            the "Scheduled Automation / Realtime Watch Automation" tabs on the Console. Combines a repository
            + file glob match pattern (<code>watchPattern</code>, e.g. <code>meetings/**/*.md</code>) +
            trigger actions (<code>watchActions</code>: <code>add</code> / <code>modify</code> /{' '}
            <code>rename</code>, default <code>add</code> + <code>modify</code>) + agent + Prompt; when a
            matching file event arrives, an agent run starts automatically (e.g. a meeting transcript dropped
            into the repo is turned into meeting minutes). Prompts support <code>{'{{file}}'}</code>,{' '}
            <code>{'{{fileName}}'}</code>, <code>{'{{repo}}'}</code> and <code>{'{{date}}'}</code>;
            run trigger is <code>watch</code>. Reuses run details, logs, cancellation, notifications and
            auto-commit, with a 30-second cooldown per task and file path. Controlled by the sidebar
            "Realtime Watch Automation" switch.
          </li>
          <li>
            <strong>Sidebar automation switches &amp; distribution</strong>: the lower half of the sidebar
            provides "Realtime Watch Automation" and "Scheduled Automation" switches (
            <code>realtimeAutomationEnabled</code> / <code>scheduledAutomationEnabled</code>) plus a
            distribution slider (15%–60%, default 35%, persisted in{' '}
            <code>repo-watch-sidebar-automation</code>); collapsed mode keeps compact switches.
          </li>
          <li>
            <strong>Agents Panel <code>/automation/agents</code></strong>: real-time PATH detection of 15
            whitelisted CLI agents (detection only, no execution, no caching), showing binary, resolved path
            and status, a "Refresh detection" button and <code>X / N detected</code> summary; creating /
            editing a task only allows installed agents, otherwise <code>422 AGENT_NOT_FOUND</code> is
            returned. Fixed order:
            <ul className={styles.list}>
              {AGENTS.map((agent) => (
                <li key={agent.id}>
                  <code>{agent.id}</code> ({agent.label}
                  {agent.binary ? `, executable ${agent.binary}` : ''})
                </li>
              ))}
            </ul>
            <strong>Qwen Code has been replaced by Qoder</strong> (<code>qwen</code> is no longer supported);
            <code>trae</code> uses executable <code>traecli</code>.
          </li>
          <li>
            <strong>Command Palette &amp; Global Search</strong>: click "Open command palette" in the top bar
            or press <code>⌘K / Ctrl+K</code> to search across repositories / tasks / events (
            <code>GET /api/search?q=&amp;limit=5</code>, 250ms debounce), with 7 navigation commands and
            "Toggle theme" / "Collapse / expand sidebar" quick actions for empty queries;{' '}
            <code>↑ / ↓</code> select, <code>Enter</code> run, <code>Esc</code> close.
          </li>
          <li>
            <strong>Dashboard Activity Trends</strong>: below the stat cards on Overview, 7 / 30 / 90-day
            event trend bars, activity heatmap, category distribution (File / Git / Cloud / Task with
            percentages) and Top 5 active repositories (<code>GET /api/stats/overview?days=30</code>, pure CSS
            drawing with no chart dependency).
          </li>
          <li>
            <strong>Notification Center</strong>: the top-bar bell shows unread count (
            <code>99+</code> above 99), listens to the global SSE to generate cloud event and task
            failure / timeout / skipped notifications, supports in-app view / mark all read / clear, and
            optional browser desktop notifications; notifications and preferences are persisted in browser
            localStorage.
          </li>
          <li>
            <strong>Settings <code>/settings</code></strong>: appearance &amp; layout (theme / accent color /
            timeline density / sidebar collapsed / <strong>Language</strong>: Chinese or English),
            notification preferences (browser desktop notifications / cloud events / task failures and
            permission state), shortcut reference, Sync section (sync interval 1 / 3 / 5 / 10 minutes,
            default 3 minutes; cloud polling defaults to 3 minutes while local fs watching and git polling
            30s are unaffected, via <code>GET/PATCH /api/automation/settings</code>), and about / data
            directory info; successful key actions
            also show Toast confirmations. Language selection is persisted under its own key and applies
            immediately across the entire app.
          </li>
          <li>
            <strong>Webhook</strong>: in "Manage → Webhook" view GitHub (
            <code>POST /api/webhooks/github</code>) and GitLab (<code>POST /api/webhooks/gitlab</code>)
            receiving URLs, generate / rotate the secret (shown in plaintext once), verified with
            HMAC-SHA256; push / PR / Issue events are supported, <code>ping</code> is not stored, and
            unmatched repositories return 200 without storing an event; a public tunnel only needs to expose
            these two paths.
          </li>
          <li>
            <strong>Webhook Delivery History</strong>: in "Manage → Webhook → Delivery History" view the
            latest 20 inbound deliveries (<code>GET /api/webhook/deliveries?limit=20</code>) with platform,
            event type, outcome and summary. Six outcomes are recorded: Accepted / Ignored / Unmatched repo /
            Invalid signature / Invalid payload / Secret not configured. Supports refresh and clear (
            <code>DELETE /api/webhook/deliveries</code>). Records live in the <code>webhook_deliveries</code>{' '}
            table of <code>events.db</code> (latest 200 kept) and store only summaries — never request
            bodies, headers, signatures or secrets.
          </li>
        </ul>
        <p className={styles.source}>Source: README Sections 5 + 6</p>
      </section>

      <section className={styles.chapter} id="manual-security" aria-labelledby="manual-security-title">
        <h2 className={styles.chapterTitle} id="manual-security-title">
          Security
        </h2>
        <ul className={styles.list}>
          <li>
            Cloud tokens and webhook secrets are stored primarily in the <strong>macOS system keychain</strong>;
            if unavailable they fall back to mode-600 <code>tokens.json</code> (compatible with reading old{' '}
            <code>config.json</code>) and never appear in any response, log, error message or event detail.
            The PAT input is a password field and saved tokens are not echoed; the webhook secret is shown in
            plaintext only once when generated / rotated.
          </li>
          <li>
            The service binds only to <code>127.0.0.1</code>; Host allowlist + same-origin Origin enforcement
            on mutating requests (<code>/api/webhooks/github</code> and <code>/api/webhooks/gitlab</code> are
            exempt, anchored by HMAC-SHA256 signatures) prevent DNS rebinding and local CSRF.
          </li>
          <li>
            Path traversal protection rejects absolute paths, <code>..</code>, <code>\</code>, NUL,
            leading <code>-</code>, <code>.git/</code> and symlink escapes; git history requires a verified
            git tree and a 40-character SHA ref.
          </li>
          <li>
            Preview MIME allowlist (text always served as <code>text/plain</code>, images, PDF; SVG
            forbidden), <code>nosniff</code> + <code>CSP sandbox</code>; downloads use <code>attachment</code>.
          </li>
          <li>
            Cloud API calls only target official domains (<code>api.github.com</code> /{' '}
            <code>gitlab.com</code>) and never follow redirects.
          </li>
          <li>
            Automation tasks can only invoke the <strong>15 whitelisted</strong> CLI agents; there is no
            custom command or shell entry point; <code>child_process.spawn</code> always uses{' '}
            <code>shell: false</code> and the prompt is passed as a single argv element (isolated with{' '}
            <code>--</code> terminator for positional groups) or a single{' '}
            <code>--flag=&lt;prompt&gt;</code> element without splitting or concatenation; agent detection
            only checks PATH file executability (<code>isFile</code> + <code>X_OK</code>), never executing
            any CLI. Whitelisted CLIs run with your local user privileges and prompts are not sandboxed —
            schedule only trusted prompts and trusted repositories.
          </li>
        </ul>
        <p className={styles.source}>Source: README Section 7</p>
      </section>

      <section className={styles.chapter} id="manual-testing" aria-labelledby="manual-testing-title">
        <h2 className={styles.chapterTitle} id="manual-testing-title">
          Testing
        </h2>
        <p>
          <code>bash scripts/test.sh</code> is the repository's<strong> single acceptance entry</strong>;
          its SHA-256 checksum is locked in <code>scripts/test.sh.sha256</code> and verified before running.
        </p>
        <pre className={styles.codeBlock}>
          <code>bash scripts/test.sh</code>
        </pre>
        <p>Aggregates lint, typecheck, test and build for all workspaces (shared / backend / frontend):</p>
        <pre className={styles.codeBlock}>
          <code>npm run ci</code>
        </pre>
        <p>
          E2E has 6 cases (page load / local repo registration / theme switch / 9-chapter manual / SSE
          event stream / syntax highlighting):
        </p>
        <pre className={styles.codeBlock}>
          <code>cd e2e &amp;&amp; npx playwright test</code>
        </pre>
        <p className={styles.source}>Source: README Sections 8 + 9</p>
      </section>

      <section className={styles.chapter} id="manual-quickstart" aria-labelledby="manual-quickstart-title">
        <h2 className={styles.chapterTitle} id="manual-quickstart-title">
          Quick Start
        </h2>
        <ol className={styles.list}>
          <li>
            Register a local repository:
            <pre className={styles.codeBlock}>
              <code>repo-watch register &lt;local repo path&gt;</code>
            </pre>
          </li>
          <li>
            Open <code>http://127.0.0.1:6500</code> in your browser to view the event stream and file browser.
          </li>
          <li>
            Cloud repositories: add a GitHub / GitLab PAT on the Manage page; tokens are stored in the{' '}
            <strong>macOS system keychain</strong>, falling back to mode-600 <code>tokens.json</code>{' '}
            (compatible with reading old <code>config.json</code>).
          </li>
          <li>
            In Repositories you can filter by status / runtime state / type and switch between active-first,
            alphabetical or registration-time sorting; click a name for details.
          </li>
          <li>
            In "Automation → Console" create a task (pick an installed agent and a template or custom cron /
            Prompt), run it immediately and inspect log tail and auto-commit in run history, or click "View
            details" for full logs, copy / refresh and cancel run; check "Agents" for local detection.
          </li>
          <li>
            In "Manage → Webhook" generate / rotate the secret, fill in the GitHub / GitLab webhook URL and
            signing secret, then check Delivery History and clear it if needed.
          </li>
          <li>Switch dark / light theme and accent color using the settings gear or the Settings page.</li>
          <li>
            Press <code>⌘K / Ctrl+K</code> to open the command palette and search repositories, tasks or
            events; adjust in-app and desktop notification preferences under "Settings → Notifications", and
            switch the <strong>Language</strong> setting between Chinese and English under "Settings →
            Appearance &amp; Layout".
          </li>
        </ol>

        <h3>How to fill in a local path</h3>
        <ol className={styles.list}>
          <li>Open "Manage" in the left sidebar and find the "Local Repositories" section.</li>
          <li>
            Enter the <strong>absolute path</strong> of the repository to monitor (for example{' '}
            <code>/Users/you/projects/my-repo</code>) and click "Register local repo".
          </li>
          <li>
            You can also enter a parent directory and click "Scan parent directory" to discover and register
            all git repositories underneath.
          </li>
          <li>The path must be an existing directory; a git repository is recommended.</li>
        </ol>

        <h3>How to fill in a PAT</h3>
        <ol className={styles.list}>
          <li>
            On the Manage page, in "Cloud Repositories", select <strong>GitHub</strong> or{' '}
            <strong>GitLab</strong>.
          </li>
          <li>
            Get a Personal Access Token:
            <ul className={styles.list}>
              <li>
                GitHub: Settings → Developer settings → Personal access tokens (classic) → generate a token
                with the <code>repo</code> scope.
              </li>
              <li>
                GitLab: Settings → Access Tokens → create a token with the <code>read_api</code> scope.
              </li>
            </ul>
          </li>
          <li>
            Paste the PAT into the "Access Token (PAT)" password field (never shown in plaintext) and click
            "Save credential".
          </li>
          <li>
            Click "List cloud repos", check the repositories to monitor, then click "Add selected repos".
          </li>
        </ol>
        <p>
          PATs are stored in the <strong>macOS system keychain</strong>, falling back to mode-600{' '}
          <code>tokens.json</code> (compatible with reading old <code>config.json</code>), never uploaded or
          echoed in the UI or logs.
        </p>
        <p className={styles.source}>Source: README Sections 3 / 7 + App UI</p>
      </section>
    </section>
  );
}
