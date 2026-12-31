import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { Task, TaskRunStatus, TaskRunTrigger } from '@repo-watch/shared';
import type { EventStore } from '../store/eventStore';
import type { Registry } from '../registry';
import type { TaskStore, TaskRunRow } from './taskStore';
import { AGENT_SPECS, buildAgentArgs } from './agentRegistry';

export interface ChildProcessLike {
  pid?: number;
  stdout?: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  stderr?: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill?(signal?: NodeJS.Signals | number): boolean;
}

export interface SpawnOptionsLike {
  cwd: string;
  env: NodeJS.ProcessEnv;
  detached: boolean;
  stdio: ['ignore', 'pipe', 'pipe'];
  shell: false;
}

export interface ExecGitResult { exitCode: number | null; stdout: string; stderr: string; }
export type ExecGit = (args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<ExecGitResult>;
export type KillProcessGroup = (pgid: number, signal: NodeJS.Signals) => void;

export interface TaskRunnerOptions {
  store: TaskStore;
  events: EventStore;
  registry: Registry;
  controlRoot: string;
  now?: () => Date;
  timeoutMs?: number;
  killGraceMs?: number;
  spawnProcess?: (bin: string, args: string[], opts: SpawnOptionsLike) => ChildProcessLike;
  execGit?: ExecGit;
  killProcessGroup?: KillProcessGroup;
}

interface ActiveRun {
  runId: string;
  task: Task;
  repoPath: string;
  filePath?: string;
  pgid: number | null;
  finalized: boolean;
  processExited: boolean;
  /** Timeout timer: cleared as soon as the run reaches a terminal state. */
  timers: NodeJS.Timeout[];
  /** Resolved when the child exits (close/error): lets stop() await the kill chain. */
  exitWaiters: Array<() => void>;
}

interface TerminalResult {
  status: TaskRunStatus;
  exitCode: number | null;
  error: string | null;
  commitHash: string | null;
}

const GIT_TIMEOUT_MS = 60_000;

function pad(value: number): string { return String(value).padStart(2, '0'); }
export function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
export function localDateTime(date: Date): string {
  return `${localDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Replace {{date}} / {{repo}} / {{file}} / {{fileName}} in a prompt; the stored
 * prompt keeps the placeholders. filePath is the repo-relative watched path
 * (Phase 16); when absent, file placeholders expand to ''. */
export function replacePlaceholders(prompt: string, repoName: string, date: Date, filePath?: string): string {
  const fileName = filePath ? path.posix.basename(filePath.replace(/\\/g, '/')) : '';
  return prompt
    .replace(/\{\{date\}\}/g, localDate(date))
    .replace(/\{\{repo\}\}/g, repoName)
    .replace(/\{\{file\}\}/g, filePath ?? '')
    .replace(/\{\{fileName\}\}/g, fileName);
}

function defaultExecGit(args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<ExecGitResult> {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn('git', args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    } catch (error) {
      resolve({ exitCode: null, stdout: '', stderr: (error as Error).message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: ExecGitResult) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish({ exitCode: null, stdout, stderr: `${stderr}\ngit timed out` });
    }, opts.timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', error => finish({ exitCode: null, stdout, stderr: error.message }));
    child.on('close', code => finish({ exitCode: code, stdout, stderr }));
  });
}

/**
 * Phase 10b §3.5: spawns whitelisted CLI agents in their own process group,
 * enforces the 30-minute timeout, streams output to a run log, and commits the
 * target repo on exit 0. Every terminal transition goes through finalize(),
 * which writes the run row exactly once and emits one task_run event.
 */
export class TaskRunner {
  private readonly store: TaskStore;
  private readonly events: EventStore;
  private readonly registry: Registry;
  private readonly controlRoot: string;
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly killGraceMs: number;
  private readonly spawnProcess: (bin: string, args: string[], opts: SpawnOptionsLike) => ChildProcessLike;
  private readonly execGit: ExecGit;
  private readonly killProcessGroup: KillProcessGroup;
  private readonly logDir: string;
  private readonly active = new Map<string, ActiveRun>();
  private readonly executions = new Set<Promise<void>>();
  private readonly pendingEmits: Promise<unknown>[] = [];

  constructor(options: TaskRunnerOptions) {
    this.store = options.store;
    this.events = options.events;
    this.registry = options.registry;
    this.controlRoot = options.controlRoot;
    this.now = options.now ?? (() => new Date());
    this.timeoutMs = options.timeoutMs ?? 30 * 60_000;
    this.killGraceMs = options.killGraceMs ?? 5_000;
    this.spawnProcess = options.spawnProcess ?? ((bin, args, opts) => spawn(bin, args, opts) as unknown as ChildProcessLike);
    this.execGit = options.execGit ?? defaultExecGit;
    this.killProcessGroup = options.killProcessGroup ?? ((pgid, signal) => { process.kill(-pgid, signal); });
    this.logDir = path.join(this.controlRoot, 'task-logs');
    fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
  }

  /** True when the task has an active process or a persisted running run. */
  isRunning(taskId: string): boolean {
    for (const active of this.active.values()) if (active.task.id === taskId) return true;
    return this.store.hasRunningRun(taskId);
  }

  /** Create a running run and spawn the agent asynchronously; returns the runId.
   * context.filePath supplies the {{file}}/{{fileName}} placeholders (watch runs). */
  startRun(task: Task, trigger: TaskRunTrigger, context?: { filePath?: string }): string {
    const runId = randomUUID();
    const startedAt = this.now().toISOString();
    const logPath = path.join(this.logDir, `${runId}.log`);
    fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(logPath, '', { mode: 0o600 });
    this.store.createRun({
      id: runId, taskId: task.id, trigger, status: 'running', startedAt, finishedAt: null,
      exitCode: null, commitHash: null, error: null, logPath, pid: null, pgid: null,
    });
    const active: ActiveRun = { runId, task, repoPath: '', filePath: context?.filePath, pgid: null, finalized: false, processExited: false, timers: [], exitWaiters: [] };
    this.active.set(runId, active);
    const execution = this.execute(active).catch(() => undefined);
    this.executions.add(execution);
    void execution.finally(() => this.executions.delete(execution));
    return runId;
  }

  /** Record a skipped run (no process started) and emit its task_run event. */
  recordSkipped(task: Task, trigger: TaskRunTrigger, error: string): string {
    const runId = randomUUID();
    const at = this.now().toISOString();
    const logPath = path.join(this.logDir, `${runId}.log`);
    try { fs.writeFileSync(logPath, '', { mode: 0o600 }); } catch { /* logging must never crash a run */ }
    this.store.createRun({
      id: runId, taskId: task.id, trigger, status: 'skipped', startedAt: at, finishedAt: at,
      exitCode: null, commitHash: null, error, logPath, pid: null, pgid: null,
    });
    this.emitTerminal(task, runId, { status: 'skipped', exitCode: null, commitHash: null, error });
    return runId;
  }

  /**
   * Phase 13 §3.2.2: cancel one run by id. Active process → SIGTERM (the
   * SIGKILL escalation proceeds in the background, not blocking the response)
   * and finalize failed/CANCELLED_BY_USER with the existing emitTerminal event.
   * Orphan rows (DB 'running' without an active process, e.g. daemon restart)
   * are finalized the same way. Returns false for runs that are not this
   * task's, already terminal, or unknown. Never touches cancelForDelete/stopAll.
   */
  cancelRun(task: Task, runId: string): boolean {
    const active = this.active.get(runId);
    if (active) {
      if (active.task.id !== task.id) return false;
      if (active.finalized) return false;
      void this.terminateProcess(active); // escalation is bounded and async
      this.finalize(active, { status: 'failed', exitCode: null, error: 'CANCELLED_BY_USER', commitHash: null });
      return true;
    }
    // Orphan: a persisted running row with no live process.
    const row = this.store.getRun(runId);
    if (!row || row.taskId !== task.id || row.status !== 'running') return false;
    this.store.updateRun(runId, {
      status: 'failed',
      finishedAt: this.now().toISOString(),
      exitCode: null,
      commitHash: null,
      error: 'CANCELLED_BY_USER',
    });
    this.emitTerminal(task, runId, { status: 'failed', exitCode: null, commitHash: null, error: 'CANCELLED_BY_USER' });
    return true;
  }

  /** Delete-while-running: kill the process group and fail the active run. */
  cancelForDelete(task: Task): void {
    for (const active of [...this.active.values()]) {
      if (active.task.id !== task.id) continue;
      // Escalation (SIGTERM→SIGKILL) proceeds in the background; the DELETE
      // response and row deletion are not delayed by process death.
      void this.terminateProcess(active);
      this.finalize(active, { status: 'failed', exitCode: null, error: 'TASK_DELETED', commitHash: null });
    }
  }

  /** Daemon stop: kill every active process group, fail active runs, await settlement.
   *
   * Awaits the full SIGTERM→grace→SIGKILL escalation plus child close for every
   * active run, and then the in-flight handleClose/handleSuccess chains and
   * pending event writes, so the daemon never exits mid-teardown.
   */
  async stopAll(reason: 'DAEMON_STOPPED' = 'DAEMON_STOPPED'): Promise<void> {
    const terminations: Promise<void>[] = [];
    for (const active of [...this.active.values()]) {
      terminations.push(this.terminateProcess(active));
      this.finalize(active, { status: 'failed', exitCode: null, error: reason, commitHash: null });
    }
    await Promise.allSettled(terminations);
    await this.settle();
  }

  /** Wait for in-flight executions and pending event writes (used by stop).
   * Loops until both sets are empty so chains registered while waiting are
   * also awaited (codex round 2).
   */
  async settle(): Promise<void> {
    for (let guard = 0; guard < 1000; guard++) {
      const inFlight = [...this.executions];
      const pending = this.pendingEmits.splice(0);
      if (inFlight.length === 0 && pending.length === 0) return;
      await Promise.allSettled([...inFlight, ...pending]);
    }
  }

  private async execute(active: ActiveRun): Promise<void> {
    const task = active.task;
    const repo = this.registry.get(task.repoId);
    // Repo must still exist, be local, and not be archived (§3.5).
    if (!repo || repo.archived || repo.type !== 'local' || !repo.path) {
      this.finalize(active, { status: 'skipped', exitCode: null, error: 'REPO_UNAVAILABLE', commitHash: null });
      return;
    }
    // Check the path on disk before spawning so a missing dir is skipped, not
    // reported as AGENT_NOT_FOUND by the spawn error path.
    if (!fs.existsSync(repo.path)) {
      this.finalize(active, { status: 'skipped', exitCode: null, error: 'REPO_UNAVAILABLE', commitHash: null });
      return;
    }
    active.repoPath = repo.path;
    const spec = AGENT_SPECS[task.agent];
    if (!spec) { this.finalize(active, { status: 'failed', exitCode: null, error: 'SPAWN_FAILED', commitHash: null }); return; }
    const prompt = replacePlaceholders(task.prompt, repo.name, this.now(), active.filePath);
    const args = buildAgentArgs(task.agent, prompt);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      REPO_WATCH_TASK_ID: task.id,
      REPO_WATCH_RUN_ID: active.runId,
      REPO_WATCH_REPO_PATH: repo.path,
      GIT_TERMINAL_PROMPT: '0',
      CI: '1',
    };
    let child: ChildProcessLike;
    try {
      child = this.spawnProcess(spec.bin, args, { cwd: repo.path, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    } catch {
      this.finalize(active, { status: 'failed', exitCode: null, error: 'SPAWN_FAILED', commitHash: null });
      return;
    }
    const pid = typeof child.pid === 'number' && child.pid > 0 ? child.pid : null;
    if (pid !== null) {
      active.pgid = pid; // detached → the child leads its own process group
      this.store.updateRun(active.runId, { pid, pgid: pid });
    }
    const logPath = path.join(this.logDir, `${active.runId}.log`);
    const append = (chunk: Buffer | string) => {
      try { fs.appendFileSync(logPath, typeof chunk === 'string' ? chunk : chunk.toString('utf8'), { mode: 0o600 }); } catch { /* logging must never crash a run */ }
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    // Spawn failures (ENOENT/EACCES/...) arrive as an 'error' event: without a
    // listener this would crash the daemon, and the run would stay running.
    child.on('error', (error: Error) => {
      // Notify exit waiters first: stop() must observe process death even if
      // the run was already finalized by timeout/stop/delete.
      this.notifyExit(active);
      if (active.finalized) return;
      const code = (error as NodeJS.ErrnoException).code;
      this.finalize(active, { status: 'failed', exitCode: null, error: code === 'ENOENT' ? 'AGENT_NOT_FOUND' : 'SPAWN_FAILED', commitHash: null });
    });
    child.on('close', (code, signal) => {
      this.notifyExit(active);
      // Track the terminal chain in the in-flight set so settle()/stopAll()
      // wait for handleClose/handleSuccess (including its git work) (codex r2).
      const chain = this.handleClose(active, code, signal).catch(() => undefined);
      this.executions.add(chain);
      void chain.finally(() => this.executions.delete(chain));
    });
    const timer = setTimeout(() => {
      if (active.finalized) return;
      // The run is marked timeout immediately; the kill escalation proceeds in
      // the background and is bounded by the grace/bail timers.
      void this.terminateProcess(active);
      this.finalize(active, { status: 'timeout', exitCode: null, error: 'TIMEOUT', commitHash: null });
    }, this.timeoutMs);
    timer.unref?.();
    active.timers.push(timer);
  }

  /**
   * SIGTERM the process group now, escalate to SIGKILL after the grace period,
   * and resolve once the child has exited (or a bounded bail-out fires so stop()
   * can never hang forever). Grace/bail timers are referenced: during stop() the
   * daemon must stay alive until the escalation completes.
   */
  private terminateProcess(active: ActiveRun): Promise<void> {
    if (active.pgid === null || active.pgid <= 0 || active.processExited) return Promise.resolve();
    const pgid = active.pgid;
    try { this.killProcessGroup(pgid, 'SIGTERM'); } catch { /* group already gone */ }
    return new Promise<void>(resolve => {
      if (active.processExited) { resolve(); return; }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(grace);
        clearTimeout(bail);
        resolve();
      };
      active.exitWaiters.push(finish);
      const grace = setTimeout(() => {
        if (active.processExited) { finish(); return; }
        try { this.killProcessGroup(pgid, 'SIGKILL'); } catch { /* already gone */ }
      }, this.killGraceMs);
      const bail = setTimeout(finish, this.killGraceMs * 2 + 1_000);
    });
  }

  /** Child exited (close or error): clear the timeout timer and wake stop() waiters. */
  private notifyExit(active: ActiveRun): void {
    if (active.processExited) return;
    active.processExited = true;
    for (const timer of active.timers) clearTimeout(timer);
    active.timers = [];
    for (const waiter of active.exitWaiters.splice(0)) waiter();
  }

  private async handleClose(active: ActiveRun, code: number | null, _signal: NodeJS.Signals | null): Promise<void> {
    if (active.finalized) return; // timeout / delete / stop already wrote the terminal state
    if (code === 0) {
      await this.handleSuccess(active);
      return;
    }
    this.finalize(active, { status: 'failed', exitCode: code, error: `EXIT_CODE_${code ?? 'null'}`, commitHash: null });
  }

  private async handleSuccess(active: ActiveRun): Promise<void> {
    const task = active.task;
    const repo = this.registry.get(task.repoId);
    if (!repo || repo.type !== 'local' || !repo.path || !repo.isGit) {
      this.finalize(active, { status: 'success', exitCode: 0, error: null, commitHash: null });
      return;
    }
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    // Commit failures keep the git stderr tail in the run log (§3.5).
    const appendGitError = (stderr: string) => {
      if (!stderr) return;
      try {
        fs.appendFileSync(path.join(this.logDir, `${active.runId}.log`), `\n[git] ${stderr.trim()}\n`, { mode: 0o600 });
      } catch { /* logging must never crash a run */ }
    };
    const failCommit = (stderr: string) => {
      appendGitError(stderr);
      this.finalize(active, { status: 'failed', exitCode: 0, error: 'COMMIT_FAILED', commitHash: null });
    };
    try {
      const add = await this.execGit(['add', '-A'], { cwd: repo.path, env, timeoutMs: GIT_TIMEOUT_MS });
      // A stop/delete that finalized this run wins the race: no further git writes.
      if (active.finalized) return;
      if (add.exitCode !== 0) { failCommit(add.stderr); return; }
      const status = await this.execGit(['status', '--porcelain'], { cwd: repo.path, env, timeoutMs: GIT_TIMEOUT_MS });
      if (active.finalized) return;
      // A failing `git status` is a git failure, not "no changes" (codex round 1).
      if (status.exitCode !== 0) { failCommit(status.stderr); return; }
      let commitHash: string | null = null;
      if (status.stdout.trim().length > 0) {
        const message = `chore(task): ${task.name} — ${localDateTime(this.now())}`;
        const commit = await this.execGit(['commit', '-m', message], { cwd: repo.path, env, timeoutMs: GIT_TIMEOUT_MS });
        if (active.finalized) return;
        if (commit.exitCode !== 0) { failCommit(commit.stderr); return; }
        const head = await this.execGit(['rev-parse', 'HEAD'], { cwd: repo.path, env, timeoutMs: GIT_TIMEOUT_MS });
        if (active.finalized) return;
        if (head.exitCode !== 0) { failCommit(head.stderr); return; }
        commitHash = head.stdout.trim();
      }
      this.finalize(active, { status: 'success', exitCode: 0, error: null, commitHash });
    } catch (error) {
      failCommit(error instanceof Error ? error.message : '');
    }
  }

  /**
   * The ONLY place a run reaches a terminal state. Idempotent: late close
   * events, delete-while-running (row gone) and repeated calls are no-ops.
   */
  private finalize(active: ActiveRun, terminal: TerminalResult): void {
    if (active.finalized) return;
    active.finalized = true;
    for (const timer of active.timers) clearTimeout(timer);
    active.timers = [];
    this.active.delete(active.runId);
    const row = this.store.getRun(active.runId);
    if (!row || row.status !== 'running') return; // deleted or already terminal: late handler is a no-op
    this.store.updateRun(active.runId, {
      status: terminal.status,
      finishedAt: this.now().toISOString(),
      exitCode: terminal.exitCode,
      commitHash: terminal.commitHash,
      error: terminal.error,
    });
    this.emitTerminal(active.task, active.runId, terminal);
  }

  private emitTerminal(task: Task, runId: string, terminal: TerminalResult): void {
    const promise = this.events.append({
      repoId: task.repoId,
      category: 'task',
      action: 'task_run',
      source: 'task-scheduler',
      detail: {
        action: 'task_run',
        taskId: task.id,
        taskName: task.name,
        runId,
        status: terminal.status as 'success' | 'failed' | 'timeout' | 'skipped',
        commitHash: terminal.commitHash,
        exitCode: terminal.exitCode,
      },
    }).catch(() => undefined);
    this.pendingEmits.push(promise);
  }

  /** Current run rows for a task (read helper for tests). */
  runs(taskId: string, limit = 20): TaskRunRow[] {
    return this.store.listRuns(taskId, limit);
  }
}
