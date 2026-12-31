English | [简体中文](README.md)

# Repo Watch (Repository Control App) v1.0.0

Local + cloud repository (GitHub / GitLab) monitoring platform. Records file add / modify / delete / rename, git commit / push / pull / fetch / merge / branch / tag, cloud push / PR / Issue and automation task events; events are persisted as JSONL with a SQLite index. A resident local service and Web UI (`http://127.0.0.1:6500`) provide a real-time event stream, file browsing, cloud mirrors, Webhooks and scheduled automation. The entire Web UI, in-app user manual and this README are available in Chinese and English (switch language in `/settings`).

## 1. Requirements

- Node.js **>= 20**
- npm

## 2. Download & Installation

Two ways to download and install: Homebrew (recommended) or git clone from source.

### Option 1: Homebrew (recommended, macOS)

Installs the `repo-watch` command with all CLI subcommands (`start [--no-open]`, `stop`, `status`, `register`, `list`, `archive`, `rebuild`); the formula handles the `node` dependency, and the default data directory is `~/.repository-control`.

```bash
brew tap 05ca2/tap
brew install repo-watch
repo-watch start
```

### Option 2: git clone (source)

Build and run from source:

```bash
git clone https://github.com/05ca2/RepoWatch.git
cd RepoWatch
npm install
npm run build
npx repo-watch start
```

You can also start the service with `node backend/dist/cli.js start`. The service binds only to `127.0.0.1`, port **6500**, and `start` opens the browser automatically.

## 3. CLI Commands

The service binds only to `127.0.0.1`, port **6500**. `start` opens the browser automatically.

| Command | Description |
| --- | --- |
| `repo-watch start` | Start the daemon (watcher + HTTP), write a pid lock to prevent multiple instances, and open the browser |
| `repo-watch start --no-open` | Same as above, but **do not** open the browser |
| `repo-watch stop` | Gracefully stop via pid (flush queues, close watchers/db) and clean up stale pid |
| `repo-watch status` | Print runtime state, pid, port 6500, `lastSyncedAt` per repo and event count |
| `repo-watch register <path>` | Register a local repository (realpath normalization) |
| `repo-watch list [--all]` | List repositories (`--all` includes archived) |
| `repo-watch archive <id>` | Stop monitoring (soft delete; historical events preserved) |
| `repo-watch rebuild` | Idempotently rebuild the SQLite index from `events.jsonl` |

Environment variable **`REPO_WATCH_HOME`** overrides the data directory (for testing isolation); default `~/.repository-control`.

## 4. Data Storage

`~/.repository-control/` (directory mode **700**), 8 items:

| File / Directory | Description |
| --- | --- |
| `events.jsonl` | Raw event archive (authoritative source), append-only with fsync |
| `events.db` | SQLite index (`id` UNIQUE), fully and idempotently rebuildable from JSONL |
| `fp-cache.db` | File fingerprint cache (rename correlation) |
| `config.json` | Repository registry + credential metadata (no tokens after migration), mode **600**, atomic writes |
| `tokens.json` | Fallback token storage when the keychain is unavailable, mode **600**, atomic writes |
| `repo-watch.pid` | Single-instance lock (pid and start time) |
| `mirrors/` | Local mirror directories for cloud repositories (synced on demand) |
| `task-logs/` | Automation task run logs (one per run; console API returns tail <= 2000 characters; run details return up to 200,000) |

## 5. Web UI & Features

The sidebar is ordered "Overview → Repositories → Manage → Automation (collapsible group) → Manual → Settings". Its lower half provides **Realtime Watch Automation** / **Scheduled Automation** switches plus a distribution slider (15%–60%, default 35%, persisted under `repo-watch-sidebar-automation`); collapsed mode keeps compact switches. Supports dark / light themes (switch and persist in Settings), collapsible sidebar (icons + `aria-label` only), and a dismissible GitHub Star hint in the bottom right (returns 3 days after dismissal). Language can be switched between **Chinese** and **English** in `/settings` and is persisted independently (default Chinese), applying immediately to all pages, components, notifications, error messages and the in-app manual.

- **Monitoring engine**: local fs watching (chokidar, add / modify / delete / rename, fingerprint + inode correlation, 200ms debounce, initial baseline does not replay history); git polling (**30s**, commit / branch / tag, push vs fetch distinguished by remote-tracking reflog `update by push`, merge-base alignment, checkpoint dedupe); cloud polling (**3min** by default, adjustable to 1min / 3min / 5min / 10min in Settings, GitHub / GitLab PAT, ETag + event id checkpoint dedupe, exponential rate-limit backoff 1min → 30min).
- **Overview `/`**: event stat cards (total / today / file / git / cloud / repos), repository list, recent activity and SSE live event stream.
- **Repository Catalog `/repos`**: all repositories including archived; click a name for details. **Active repos first, archived last by default** (join order preserved within each group); three filters (status: all / active / archived; runtime state: all / running / stopped / error; type: all / local / GitHub / GitLab, AND-combined, showing only matches); 5 sort orders (default active-first, name A→Z, name Z→A, time ascending, time descending by `createdAt`); shows `X / Y repositories` count, reset filters (keeps sorting) and a no-match empty state.
- **Manage `/manage`**: register local repositories (absolute path, realpath normalization), scan parent directory; cloud credentials (GitHub / GitLab PAT in a password field, stored primarily in the system keychain, falling back to `tokens.json`, list / delete); list and add cloud repositories; Webhook config (GitHub / GitLab receiving URLs, generate / rotate secret shown once in plaintext, public tunnel hint); active / archived registered repository lists.
- **Repository Details `/repos/:id`**: event stream (live connection state + `Last-Event-ID` reconnection replay, filter by category / action / time / keyword and pagination), file browser, syntax-highlighted preview, download, git history versions (40-character SHA only); cloud repos also show mirror status (syncing / ready / error), sync time and "Sync now", with a file-list notice while syncing or on error.
- **Automation (collapsible group)**:
  - **Automation Console `/automation/console`** (old `/tasks` redirects here): create / edit tasks (name, target repo, agent, 5-field cron + 4 presets + next 3 run preview, Prompt, template), built-in "Daily AI News" template (`{{date}}` placeholder); three states **Active / Inactive / Archived** with stats and filters; enable/disable, run now, archive / unarchive, run history and log tail (`logTail`). A running task cannot be archived (`409 TASK_RUNNING`), an archived task cannot run (`410 TASK_ARCHIVED`); overlapping scheduled runs are skipped with an event, single runs time out after 30 minutes with forced termination, and orphaned runs are recovered on restart. On success (exit 0) the app automatically runs `git add -A && git commit` (no push) with message `chore(task): <name> — <YYYY-MM-DD HH:mm>`, records `commitHash` and writes a `category=task` event. Each run in history has a "View details" link to the **Run Details page `/automation/console/runs/:taskId/:runId`**: trigger, start/end time, duration, exit code, commit and error in one place, full log up to the last 200,000 characters (with a truncation notice), copy logs and refresh. A running task can be cancelled ("Cancel Run", recorded as `CANCELLED_BY_USER` failure, after which it can be run again immediately).
  - **Realtime Watch Automation (watch)**: listed alongside scheduled automations via the "Scheduled Automation / Realtime Watch Automation" tabs on the Console. Combines a repository + file glob match pattern (`watchPattern`, e.g. `meetings/**/*.md`) + trigger actions (`watchActions`: `add` / `modify` / `rename`, default `add` + `modify`) + agent + Prompt; when a matching file event arrives, an agent run starts automatically (e.g. a meeting transcript dropped into the repo is turned into meeting minutes). Prompts support `{{file}}` (repo-relative path), `{{fileName}}` (basename), `{{repo}}` and `{{date}}`; runs reuse existing run history, details, logs, cancellation, notifications and auto-commit, with a 30-second cooldown per task and file path. Controlled by the sidebar "Realtime Watch Automation" switch (`realtimeAutomationEnabled`).
  - **Webhook Delivery History** (Manage → Webhook → Delivery History): latest 20 inbound deliveries (platform / event type / outcome / summary) with 6 outcomes: Accepted / Ignored / Unmatched repo / Invalid signature / Invalid payload / Secret not configured; refresh and clear supported. Records live in the `webhook_deliveries` table of `events.db` (latest 200 kept), storing only summaries — **never request bodies, headers, signatures or secrets**.
  - **Agents Panel `/automation/agents`**: real-time PATH detection of whitelisted CLI agents (detection only, no caching), showing binary, resolved path and installed status, `X / N detected` summary and "Refresh detection". Creating / editing a task **only allows installed agents**, otherwise `422 AGENT_NOT_FOUND` is returned.
  - **15 whitelisted agents** (fixed order): `pi`, `codebuddy` (CodeBuddy), `codex` (Codex), `claude` (Claude), `opencode` (OpenCode), `gemini` (Gemini), `cursor-agent` (Cursor Agent), `goose` (Goose), `grok` (Grok), `qoder` (Qoder), `aider` (Aider), `trae` (Trae, executable `traecli`), `zcode` (ZCode), `copilot` (GitHub Copilot), `kimi` (Kimi Code). **Qwen Code has been replaced by Qoder**; `qwen` is no longer supported.
- **User Manual `/manual`**: 9-chapter in-app guide synced with this README; available in both Chinese and English with the same chapter anchors.
- **Settings `/settings`**: appearance & layout (theme / accent color / timeline density / **Language** switch between Chinese and English / sidebar collapsed), **Sync** (sync interval selectable 1 / 3 / 5 / 10 minutes, default 3 minutes; local fs watching and git polling 30s are unaffected), notification preferences (desktop browser notifications / cloud events / task failures and permission state), shortcut reference, and about / data directory; the sidebar entry "Settings" follows "Manual".
- **Command Palette (⌘K / Ctrl+K)**: top-bar search button or shortcut, global search across repositories / tasks / events (250ms debounce), plus page navigation, toggle theme, collapse / expand sidebar quick actions; ↑↓ select, Enter run, Esc close.
- **Dashboard Activity Trends**: 7 / 30 / 90-day event trend bars, activity heatmap, category distribution (File / Git / Cloud / Task) and Top 5 active repositories below the stat cards (pure CSS drawing, no chart dependency).
- **Notification Center & Toast**: top-bar bell shows unread count, listens to SSE to generate cloud event and task failure / timeout / skipped notifications (persisted in-app list, optional browser desktop notifications, mark all read / clear / preferences in Settings); successful task create, edit, run, archive, unarchive, delete and agent refresh actions show toast confirmations.

## 6. HTTP API / SSE / Webhook

- REST `/api/*` provides repositories, events, files, cloud credentials / mirrors, Webhook config and automation task endpoints; `GET /api/search?q=&limit=5` read-only global search across repos / tasks / events, `GET /api/stats/overview?days=30` daily trends, category totals and Top 5 active repos; `GET/PATCH /api/automation/settings` reads/updates automation switches (`realtimeAutomationEnabled` / `scheduledAutomationEnabled`) and sync interval (`syncIntervalMs`, default 180000, one of 60000/180000/300000/600000); `GET /api/tasks?type=watch|schedule` filters by task type, tasks support `type`/`watchPattern`/`watchActions` and `TaskRunTrigger` includes `watch`; `GET /api/tasks/:id/runs/:runId` returns single-run details (full log tail up to 200,000 characters + truncation flag), `POST /api/tasks/:id/runs/:runId/cancel` cancels a running run (`CANCELLED_BY_USER`), `GET /api/webhook/deliveries?limit=1..200` (optional `platform` / `outcome` filters) queries delivery history, `DELETE /api/webhook/deliveries` clears delivery records; SSE `/api/events/stream` supports `Last-Event-ID` reconnect replay and category / action / time / keyword filters; production serves `frontend/dist` with SPA deep-link fallback.
- Webhook endpoints: `POST /api/webhooks/github`, `POST /api/webhooks/gitlab`; HMAC-SHA256 signature verification, push / PR / Issue events; `ping` is not stored, unmatched repositories return `200` without storing an event. These two paths are exempt from same-origin `Origin` checks (all other mutating POST / PATCH / DELETE enforce same-origin Origin). A public tunnel only needs to expose these two paths; the secret is generated / rotated in "Manage → Webhook" and shown in plaintext only once.

## 7. Security

- Cloud tokens and Webhook secrets are stored primarily in the **macOS system keychain** (values passed via stdin to `security -i`, never in process arguments). After successful migration `config.json` contains no secrets; if the keychain is unavailable or migration is skipped, old tokens temporarily remain in `config.json` (**600**) and new tokens go to `tokens.json` (**600**, atomic writes). Tokens never appear in responses, logs, error messages or event details; Webhook secrets are returned in plaintext only once on generation / rotation.
- The service binds only to **`127.0.0.1`**; Host allowlist + same-origin Origin enforcement on mutating requests (except the two webhook paths, anchored by HMAC signatures) prevent DNS rebinding and local CSRF.
- Path traversal protection rejects absolute paths, `..`, `\`, NUL, leading `-`, `.git/` and symlink escapes; git history requires a verified git tree and a 40-character SHA ref.
- Preview MIME allowlist (text always `text/plain`, images, PDF; SVG forbidden), `nosniff` + `CSP sandbox`; downloads use `attachment`.
- Cloud API calls only target official domains (`api.github.com` / `gitlab.com`) and never follow redirects.
- Automation only allows the **15 whitelisted** CLI agents; no custom commands or shell entry points; `child_process.spawn` always uses `shell: false` and the prompt is passed as a single argv element (positional groups isolated with `--`) or a single `--flag=<prompt>` element without shell splitting or concatenation. Agent detection only checks PATH file executability (`isFile` + `X_OK`), never executing any CLI; logs contain no environment variables or tokens, but whitelisted CLIs run with your local user privileges and prompts are not sandboxed — schedule only trusted prompts and trusted repositories.

## 8. Fixed Test Script (Single Acceptance Entry)

```bash
bash scripts/test.sh
```

This script is the repository's **single acceptance entry**, with its SHA-256 checksum locked in `scripts/test.sh.sha256`; it verifies its own integrity before running. **No agent may modify `scripts/test.sh`**; only the user may explicitly request changes, after which the checksum must be regenerated:

```bash
shasum -a 256 scripts/test.sh > scripts/test.sh.sha256
```

## 9. Testing & Development

```bash
npm run ci
```

Aggregates lint, typecheck, test and build across all workspaces (shared / backend / frontend).

E2E (6 cases: page load / local repository registration / theme switch / 9-chapter manual / SSE event stream / syntax highlighting):

```bash
cd e2e && npx playwright test
```

Phase specs and acceptance records live in [`docs/specs/`](docs/specs/) and `docs/acceptance-phase-*.md`.
