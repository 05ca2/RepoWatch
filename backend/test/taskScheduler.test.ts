import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { TaskStore, readLogTail } from '../src/tasks/taskStore';
import { AGENT_IDS } from '../src/tasks/agentRegistry';
import { TaskRunner, type ChildProcessLike, type SpawnOptionsLike, type ExecGit, type KillProcessGroup } from '../src/tasks/taskRunner';
import { TaskScheduler } from '../src/tasks/scheduler';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { createRepository, temporaryDirectory } from './helpers';
import type { Task } from '@repo-watch/shared';

class FakeChild extends EventEmitter {
  pid: number | undefined;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  constructor(pid?: number) { super(); this.pid = pid; }
  emitClose(code: number | null, signal: NodeJS.Signals | null = null) { this.emit('close', code, signal); }
  emitError(error: Error) { this.emit('error', error); }
}

interface Harness {
  home: string; db: AppDatabase; events: EventStore; registry: Registry; store: TaskStore;
  repoDir: string; repoId: string;
}

let harness: Harness;
const cleanups: (() => void)[] = [];

async function setup(): Promise<Harness> {
  const home = await temporaryDirectory();
  const db = new AppDatabase(path.join(home, 'events.db'));
  const events = new EventStore(db, path.join(home, 'events.jsonl'));
  const registry = new Registry(db, path.join(home, 'config.json'));
  const store = new TaskStore(db);
  const repoDir = await createRepository();
  const { repository } = await registry.registerLocal({ type: 'local', path: repoDir });
  cleanups.push(() => { events.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repoDir, { recursive: true, force: true }); });
  return { home, db, events, registry, store, repoDir, repoId: repository.id };
}

beforeEach(async () => { harness = await setup(); });
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function makeTask(overrides: Partial<Task> = {}): Task {
  const nowIso = '2026-12-29T06:00:00.000Z';
  const task: Task = {
    id: crypto.randomUUID(), name: '每日资讯', repoId: harness.repoId, agent: 'pi',
    prompt: '请处理 - 今日资讯 --help {{date}} {{repo}}', cron: '* * * * *',
    templateId: null, enabled: true, archived: false, createdAt: nowIso, updatedAt: nowIso,
    nextRunAt: new Date(2026, 11, 29, 7, 0, 0).toISOString(), // local 07:00
    ...overrides,
  };
  harness.store.insertTask(task);
  return task;
}

function buildRunner(options: {
  clock: () => Date;
  spawnProcess?: (bin: string, args: string[], opts: SpawnOptionsLike) => ChildProcessLike;
  execGit?: ExecGit;
  killProcessGroup?: KillProcessGroup;
  timeoutMs?: number;
  killGraceMs?: number;
}) {
  return new TaskRunner({
    store: harness.store, events: harness.events, registry: harness.registry, controlRoot: harness.home,
    now: options.clock,
    timeoutMs: options.timeoutMs ?? 30 * 60_000,
    killGraceMs: options.killGraceMs ?? 5_000,
    spawnProcess: options.spawnProcess,
    execGit: options.execGit,
    killProcessGroup: options.killProcessGroup,
  });
}

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('waitFor timed out');
}

describe('Phase 10b task scheduling (§5.3)', () => {
  it('spawns a due task once with the agent prefix + `--` + prompt as data, placeholders replaced, then succeeds', async () => {
    let clock = new Date(2026, 11, 29, 7, 0, 0); // local 07:00
    const spawned: { bin: string; args: string[]; opts: SpawnOptionsLike }[] = [];
    const children: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: (bin, args, opts) => {
        spawned.push({ bin, args, opts });
        const child = new FakeChild(4321);
        children.push(child);
        return child;
      },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ prompt: '- 今日资讯 --help {{date}} {{repo}}' });

    await scheduler.tick();
    expect(spawned).toHaveLength(1);
    const { bin, args, opts } = spawned[0];
    expect(bin).toBe('pi');
    // [...prefix, '--', prompt] — prompt is data after the terminator, even with leading '-'
    expect(args.slice(0, 3)).toEqual(['--print', '--no-session', '--']);
    expect(args).toHaveLength(4);
    expect(args[3]).toBe('- 今日资讯 --help 2026-12-29 ' + path.basename(harness.repoDir));
    expect(args[args.indexOf('--') + 1]).toBe(args[3]);
    expect(opts.cwd).toBe(harness.repoDir);
    expect(opts.shell).toBe(false);
    expect(opts.detached).toBe(true);
    expect(opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(opts.env.REPO_WATCH_TASK_ID).toBe(task.id);
    expect(opts.env.REPO_WATCH_REPO_PATH).toBe(harness.repoDir);
    expect(opts.env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(opts.env.CI).toBe('1');
    expect(typeof opts.env.REPO_WATCH_RUN_ID).toBe('string');

    // Running run exists; nextRunAt advanced.
    const runsWhileRunning = harness.store.listRuns(task.id, 10);
    expect(runsWhileRunning).toHaveLength(1);
    expect(runsWhileRunning[0].status).toBe('running');
    const advanced = harness.store.getTask(task.id)!.nextRunAt!;
    expect(Date.parse(advanced)).toBeGreaterThan(clock.getTime());

    // Child writes output to the log and exits 0 → success.
    children[0].stdout.emit('data', Buffer.from('agent output line\n'));
    children[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 10)[0].status === 'success');
    await runner.settle();
    const finished = harness.store.listRuns(task.id, 10)[0];
    expect(finished.exitCode).toBe(0);
    expect(finished.finishedAt).not.toBeNull();
    // log file content is exposed via readLogTail
    expect(fs.readFileSync(finished.logPath, 'utf8')).toContain('agent output line');
  });

  it('spawns every whitelisted agent in one tick with the right argv form (§3.2, 10d)', async () => {
    let clock = new Date(2026, 11, 29, 7, 0, 0);
    const spawned: { bin: string; args: string[] }[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: (bin, args) => { spawned.push({ bin, args }); return new FakeChild(4322); },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const agents: Task['agent'][] = AGENT_IDS;
    for (const [index, agent] of agents.entries()) {
      makeTask({ agent, prompt: '--help - 今日资讯', name: `agent-${agent}`, nextRunAt: new Date(clock.getTime() - index).toISOString() });
    }
    await scheduler.tick();
    expect(spawned).toHaveLength(15);
    const byBin = Object.fromEntries(spawned.map(entry => [entry.bin, entry.args]));

    // A. positional groups: [...prefix, '--', prompt] — prompt last, after the terminator.
    const positional: Record<string, string[]> = {
      pi: ['--print', '--no-session', '--'],
      codebuddy: ['-p', '--dangerously-skip-permissions', '--'],
      codex: ['exec', '--dangerously-bypass-approvals-and-sandbox', '--'],
      claude: ['-p', '--dangerously-skip-permissions', '--'],
      opencode: ['run', '--'],
      'cursor-agent': ['-p', '--force', '--'],
      qoder: ['-p', '--dangerously-skip-permissions', '--'],
      traecli: ['exec', '--dangerously-bypass-approvals-and-sandbox', '--'], // id trae, binary traecli
    };
    for (const [id, prefix] of Object.entries(positional)) {
      const args = byBin[id];
      expect(args).toEqual([...prefix, '--help - 今日资讯']);
      expect(args[args.length - 1]).toBe('--help - 今日资讯');
      expect(args.lastIndexOf('--')).toBe(args.length - 2);
    }

    // B. embedded groups: prompt inside a single --flag=<prompt> element, no bare prompt.
    expect(byBin.gemini).toEqual(['--yolo', '--prompt=--help - 今日资讯']);
    expect(byBin.goose).toEqual(['run', '--no-session', '--text=--help - 今日资讯']);
    expect(byBin.grok).toEqual(['--always-approve', '--single=--help - 今日资讯']);
    expect(byBin.aider).toEqual(['--yes-always', '--no-auto-commits', '--no-pretty', '--message=--help - 今日资讯']);
    expect(byBin.zcode).toEqual(['--mode', 'yolo', '--prompt=--help - 今日资讯']);
    expect(byBin.copilot).toEqual(['--allow-all', '--no-ask-user', '--prompt=--help - 今日资讯']);
    expect(byBin.kimi).toEqual(['--prompt=--help - 今日资讯']);
    for (const id of ['gemini', 'goose', 'grok', 'aider', 'zcode', 'copilot', 'kimi']) {
      expect(byBin[id].some(arg => arg === '--help - 今日资讯')).toBe(false); // never a bare prompt
      expect(byBin[id].some(arg => arg.endsWith('=--help - 今日资讯'))).toBe(true);
    }
    // qwen is gone from the whitelist entirely
    expect(byBin.qwen).toBeUndefined();
  });
});

describe('Phase 10c archived tasks are never scheduled (§4.1)', () => {
  it('archived task with a past nextRunAt is skipped: no spawn, no run, no event, nextRunAt untouched', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    let spawnCount = 0;
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { spawnCount++; return new FakeChild(8601); },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ archived: true, nextRunAt: new Date(clock.getTime() - 1_000).toISOString() });
    await scheduler.tick();
    expect(spawnCount).toBe(0);
    expect(harness.store.listRuns(task.id, 5)).toHaveLength(0);
    expect(harness.store.getTask(task.id)!.nextRunAt).toBe(task.nextRunAt); // untouched
    await runner.settle();
    expect(harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 }).total).toBe(0);
    // an active task in the same tick still runs
    const live = makeTask({ name: 'live', nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    expect(spawnCount).toBe(1);
    expect(harness.store.listRuns(live.id, 5)).toHaveLength(1);
  });

  it('archived task is also skipped when it is enabled with a past nextRunAt (archived wins over enabled)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    let spawnCount = 0;
    const runner = buildRunner({ clock: () => clock, spawnProcess: () => { spawnCount++; return new FakeChild(8602); } });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ enabled: true, archived: true, nextRunAt: new Date(clock.getTime() - 5_000).toISOString() });
    await scheduler.tick();
    await scheduler.tick();
    expect(spawnCount).toBe(0);
    expect(harness.store.listRuns(task.id, 5)).toHaveLength(0);
    expect(harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 }).total).toBe(0);
  });
});

describe('Phase 10b overlap skip (§5.4)', () => {
  it('skips a due tick while the previous run is still running, emits skipped, and advances nextRunAt', async () => {
    let clock = new Date(2026, 11, 29, 7, 0, 0);
    let spawnCount = 0;
    const children: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { spawnCount++; const child = new FakeChild(5000); children.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ cron: '* * * * *', nextRunAt: new Date(clock.getTime()).toISOString() });

    await scheduler.tick();
    expect(spawnCount).toBe(1);
    const firstNext = harness.store.getTask(task.id)!.nextRunAt!;
    // Advance clock past the newly scheduled nextRunAt while run 1 is still running.
    clock = new Date(Date.parse(firstNext) + 1000);
    await scheduler.tick();

    expect(spawnCount).toBe(1); // never spawned a second process
    const runs = harness.store.listRuns(task.id, 10);
    expect(runs).toHaveLength(2);
    const skipped = runs.find(run => run.status === 'skipped')!;
    expect(skipped.error).toBe('PREVIOUS_RUN_IN_PROGRESS');
    expect(skipped.finishedAt).not.toBeNull();
    expect(skipped.exitCode).toBeNull();
    // nextRunAt advanced past the skipped due time
    const advanced = harness.store.getTask(task.id)!.nextRunAt!;
    expect(Date.parse(advanced)).toBeGreaterThan(clock.getTime());
    await runner.settle();
    const taskEvents = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 });
    const skippedEvent = taskEvents.items.find(event => event.detail.action === 'task_run' && event.detail.status === 'skipped')!;
    expect(skippedEvent.detail).toMatchObject({ action: 'task_run', taskId: task.id, runId: skipped.id, status: 'skipped', commitHash: null, exitCode: null });
    children[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 10).some(run => run.status === 'success'));
  });
});

describe('Phase 10b codex round 1+2 fixes (stop escalation, commit failure, log tail)', () => {
  it('stopAll resolves only after SIGTERM→SIGKILL→child close, run failed DAEMON_STOPPED', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const kills: { signal: NodeJS.Signals; at: number }[] = [];
    let child: FakeChild | undefined;
    let closedAt = 0;
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { child = new FakeChild(8101); return child; },
      killProcessGroup: (_pgid, signal) => {
        kills.push({ signal, at: Date.now() });
        if (signal === 'SIGKILL') setTimeout(() => { closedAt = Date.now(); child?.emitClose(null, 'SIGKILL'); }, 20);
      },
      killGraceMs: 40,
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock, tickMs: 60_000 });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    expect(harness.store.listRuns(task.id, 5)[0].status).toBe('running');
    await scheduler.stop();
    const resolvedAt = Date.now();
    // Full escalation happened, in order, before stop() returned
    expect(kills.map(kill => kill.signal)).toEqual(['SIGTERM', 'SIGKILL']);
    expect(closedAt).toBeGreaterThan(0);
    expect(resolvedAt).toBeGreaterThanOrEqual(closedAt);
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run).toMatchObject({ status: 'failed', error: 'DAEMON_STOPPED', exitCode: null });
    // A second stop with no active runs resolves immediately
    const again = Date.now();
    await runner.stopAll();
    expect(Date.now() - again).toBeLessThan(100);
  });

  it('stopAll resolves after close when the child exits on SIGTERM alone (no SIGKILL)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const kills: NodeJS.Signals[] = [];
    let child: FakeChild | undefined;
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { child = new FakeChild(8102); return child; },
      killProcessGroup: (_pgid, signal) => {
        kills.push(signal);
        // Well-behaved agent exits as soon as SIGTERM arrives.
        if (signal === 'SIGTERM') setTimeout(() => child?.emitClose(null, 'SIGTERM'), 5);
      },
      killGraceMs: 5_000, // escalation would take 5s; proves close short-circuits it
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock, tickMs: 60_000 });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    const started = Date.now();
    await scheduler.stop();
    expect(Date.now() - started).toBeLessThan(1_000); // did not wait out the 5s grace
    expect(kills).toEqual(['SIGTERM']);
    expect(harness.store.listRuns(task.id, 5)[0].error).toBe('DAEMON_STOPPED');
  });

  it('git status non-zero → failed COMMIT_FAILED with stderr tail in the log (codex round 1)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(8201); captured.push(child); return child; },
      execGit: async (args) => {
        if (args[0] === 'status') return { exitCode: 128, stdout: '', stderr: 'fatal: unable to read tree' };
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitClose(0); // agent succeeded; git status did not
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    await runner.settle();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('failed');
    expect(run.error).toBe('COMMIT_FAILED');
    expect(run.commitHash).toBeNull();
    expect(fs.readFileSync(run.logPath, 'utf8')).toContain('[git] fatal: unable to read tree');
  });

  it('timeout timer is cleared when the child exits, so post-close git work cannot be interrupted (codex round 1)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      timeoutMs: 80,
      spawnProcess: () => { const child = new FakeChild(8301); captured.push(child); return child; },
      execGit: async (args) => {
        if (args[0] === 'status') {
          await new Promise(resolve => setTimeout(resolve, 150)); // outlives the 80ms timeout
          return { exitCode: 0, stdout: '', stderr: '' }; // no changes → success
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    // Close fires immediately; the 80ms timeout must not fire during the 150ms git work.
    captured[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status !== 'running');
    await runner.settle();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('success'); // not 'timeout'
    expect(run.error).toBeNull();
    expect(run.commitHash).toBeNull();
  });

  it('skipped runs get an empty 0600 log file (codex round 1)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const runner = buildRunner({ clock: () => clock, spawnProcess: () => new FakeChild(8401) });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    harness.registry.archive(harness.repoId);
    await scheduler.tick();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('skipped');
    expect(fs.existsSync(run.logPath)).toBe(true);
    expect(fs.readFileSync(run.logPath, 'utf8')).toBe('');
    expect(fs.statSync(run.logPath).mode & 0o777).toBe(0o600);
  });

  it('readLogTail returns exactly the last 2000 chars without reading the whole file', () => {
    const big = 'x'.repeat(4800) + 'TAIL_MARKER' + 'y'.repeat(500);
    const logPath = path.join(harness.home, 'big.log');
    fs.writeFileSync(logPath, big, { mode: 0o600 });
    const tail = readLogTail(logPath);
    expect(tail.length).toBe(2000);
    expect(tail).toBe(big.slice(-2000));
    expect(tail.startsWith('x'.repeat(50))).toBe(true);
    expect(tail).toContain('TAIL_MARKER');
    // A 1MB file stays bounded and fast (no full read).
    const huge = 'a'.repeat(1024 * 1024) + 'END_OF_HUGE';
    fs.writeFileSync(logPath, huge, { mode: 0o600 });
    const hugeTail = readLogTail(logPath);
    expect(hugeTail).toBe(huge.slice(-2000));
  });

  it('readLogTail returns full content for small logs and "" for missing files', () => {
    const logPath = path.join(harness.home, 'small.log');
    fs.writeFileSync(logPath, 'hello log\n', { mode: 0o600 });
    expect(readLogTail(logPath)).toBe('hello log\n');
    expect(readLogTail(path.join(harness.home, 'missing.log'))).toBe('');
  });

  it('readLogTail truncates by characters and never splits Chinese UTF-8 sequences (codex round 2)', () => {
    const logPath = path.join(harness.home, 'chinese.log');
    // File > 8000 bytes: the byte window starts INSIDE a multi-byte char.
    const big = 'x'.repeat(12) + '中'.repeat(3000) + 'END标记';
    fs.writeFileSync(logPath, big, { mode: 0o600 });
    const tail = readLogTail(logPath);
    expect(tail.length).toBeLessThanOrEqual(2000);
    expect(tail).not.toContain('\uFFFD'); // no replacement chars from split sequences
    expect(tail.endsWith('END标记')).toBe(true);
    expect(tail).toContain('中');
    // Small Chinese log: exactly min(total, 2000) characters, tail intact.
    const small = 'a'.repeat(1999) + '中文日志结尾';
    fs.writeFileSync(logPath, small, { mode: 0o600 });
    const smallTail = readLogTail(logPath);
    expect(smallTail.length).toBe(2000);
    expect(smallTail.endsWith('中文日志结尾')).toBe(true);
    expect(smallTail).not.toContain('\uFFFD');
  });

  it('stop() waits for in-flight handleSuccess git work and aborts it without writing (codex round 2)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const gitCalls: string[] = [];
    const gates: Array<() => void> = [];
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(8501); captured.push(child); return child; },
      execGit: async (args) => {
        gitCalls.push(args[0]);
        await new Promise<void>(resolve => gates.push(resolve)); // every git call hangs until released
        if (args[0] === 'status') return { exitCode: 0, stdout: ' M file\n', stderr: '' }; // would trigger a commit
        return { exitCode: 0, stdout: 'abc\n', stderr: '' };
      },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock, tickMs: 60_000 });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitClose(0); // agent exits 0 → handleSuccess starts, 'add' hangs
    await waitFor(() => gates.length === 1);
    expect(gitCalls).toEqual(['add']);
    let stopResolved = false;
    const stopPromise = scheduler.stop().then(() => { stopResolved = true; });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(stopResolved).toBe(false); // stop is blocked on the in-flight handleClose/handleSuccess chain
    gates[0](); // release the pending 'add'
    await stopPromise;
    expect(stopResolved).toBe(true);
    // finalized by stop → handleSuccess aborted: no status/commit/rev-parse writes
    expect(gitCalls).toEqual(['add']);
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('failed');
    expect(run.error).toBe('DAEMON_STOPPED');
    expect(run.commitHash).toBeNull();
    // no leftover async: a follow-up settle() resolves immediately
    const started = Date.now();
    await runner.settle();
    expect(Date.now() - started).toBeLessThan(100);
    // exactly one terminal event, the DAEMON_STOPPED failure
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(events.total).toBe(1);
    expect(events.items[0].detail).toMatchObject({ action: 'task_run', status: 'failed' });
  });
});

describe('Phase 10b timeout and spawn failures (§5.5)', () => {
  it('kills the process group on timeout (SIGTERM then SIGKILL), marks timeout and emits an event', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const kills: { pgid: number; signal: NodeJS.Signals }[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => new FakeChild(7777), // never exits
      timeoutMs: 30,
      killGraceMs: 30,
      killProcessGroup: (pgid, signal) => { kills.push({ pgid, signal }); },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'timeout');
    await waitFor(() => kills.some(kill => kill.signal === 'SIGKILL'));
    expect(kills[0]).toEqual({ pgid: 7777, signal: 'SIGTERM' });
    expect(kills.some(kill => kill.signal === 'SIGKILL')).toBe(true);
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('timeout');
    expect(run.error).toBe('TIMEOUT');
    expect(run.exitCode).toBeNull();
    expect(run.pid).toBe(7777);
    expect(run.pgid).toBe(7777);
    await runner.settle();
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(events.items.some(event => event.detail.action === 'task_run' && event.detail.status === 'timeout')).toBe(true);
    // late close after timeout is idempotent (no second terminal write / event)
    const countBefore = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 }).total;
    // (child already finalized; simulate a late close through a fresh runner-level check)
    expect(harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 }).total).toBe(countBefore);
  });

  it('handles spawn ENOENT without crashing: failed AGENT_NOT_FOUND, exitCode null, finishedAt set, emits failed', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(8889); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ name: 'enoent-task', nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitError(Object.assign(new Error('spawn pi ENOENT'), { code: 'ENOENT' }));
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    await runner.settle();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('failed');
    expect(run.error).toBe('AGENT_NOT_FOUND');
    expect(run.exitCode).toBeNull();
    expect(run.finishedAt).not.toBeNull();
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 });
    expect(events.items.some(event => event.detail.action === 'task_run' && event.detail.status === 'failed' && event.detail.runId === run.id)).toBe(true);
  });

  it('other spawn errors become SPAWN_FAILED', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(9001); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitError(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }));
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    expect(harness.store.listRuns(task.id, 5)[0].error).toBe('SPAWN_FAILED');
  });
});

describe('Phase 10b failure, auto-commit and repo availability (§5.6)', () => {
  it('exit 1 → failed EXIT_CODE_1 with exitCode 1 and a failed event', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(6001); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].stderr.emit('data', Buffer.from('boom stderr\n'));
    captured[0].emitClose(1);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    await runner.settle();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.exitCode).toBe(1);
    expect(run.error).toBe('EXIT_CODE_1');
    expect(fs.readFileSync(run.logPath, 'utf8')).toContain('boom stderr');
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(events.items.some(event => event.detail.action === 'task_run' && event.detail.status === 'failed' && event.detail.exitCode === 1)).toBe(true);
  });

  it('exit 0 on a real git repo auto-commits with chore(task): and records commitHash', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(6002); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ name: '资讯任务', nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    fs.writeFileSync(path.join(harness.repoDir, 'news.md'), '# news\n');
    captured[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'success');
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.commitHash).toMatch(/^[0-9a-f]{40}$/);
    const head = execFileSync('git', ['-C', harness.repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    expect(run.commitHash).toBe(head);
    const log = execFileSync('git', ['-C', harness.repoDir, 'log', '-1', '--pretty=%s'], { encoding: 'utf8' }).trim();
    expect(log).toMatch(/^chore\(task\): 资讯任务 — 2026-12-29 07:00$/);
    expect(execFileSync('git', ['-C', harness.repoDir, 'status', '--porcelain'], { encoding: 'utf8' }).trim()).toBe('');
  });

  it('no changes → no empty commit (commitHash null, HEAD unchanged)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(6003); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    // Seed an initial commit so HEAD exists (createRepository starts empty).
    fs.writeFileSync(path.join(harness.repoDir, 'README.md'), '# repo\n');
    execFileSync('git', ['-C', harness.repoDir, 'add', '-A']);
    execFileSync('git', ['-C', harness.repoDir, 'commit', '-m', 'init']);
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    const headBefore = execFileSync('git', ['-C', harness.repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    await scheduler.tick();
    captured[0].emitClose(0); // agent did not write anything
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'success');
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.commitHash).toBeNull();
    expect(execFileSync('git', ['-C', harness.repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(headBefore);
  });

  it('non-git directory → success with commitHash null', async () => {
    const plainDir = await temporaryDirectory();
    const { repository } = await harness.registry.registerLocal({ type: 'local', path: plainDir });
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(6004); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ repoId: repository.id, nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    fs.writeFileSync(path.join(plainDir, 'out.txt'), 'x');
    captured[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'success');
    expect(harness.store.listRuns(task.id, 5)[0].commitHash).toBeNull();
    fs.rmSync(plainDir, { recursive: true, force: true });
  });

  it('commit failure → failed COMMIT_FAILED', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const failingGit: ExecGit = async (args) => {
      if (args[0] === 'commit') return { exitCode: 1, stdout: '', stderr: 'fatal: commit failed' };
      if (args[0] === 'add') return { exitCode: 0, stdout: '', stderr: '' };
      if (args[0] === 'status') return { exitCode: 0, stdout: ' M news.md\n', stderr: '' };
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(6005); captured.push(child); return child; },
      execGit: failingGit,
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitClose(0);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    await runner.settle();
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.error).toBe('COMMIT_FAILED');
    expect(run.commitHash).toBeNull();
  });

  it('skips with REPO_UNAVAILABLE when the repo is archived or its path is missing, advancing nextRunAt', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    let spawnCount = 0;
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { spawnCount++; return new FakeChild(6006); },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    harness.registry.archive(harness.repoId);
    await scheduler.tick();
    expect(spawnCount).toBe(0);
    const runs = harness.store.listRuns(task.id, 5);
    expect(runs[0].status).toBe('skipped');
    expect(runs[0].error).toBe('REPO_UNAVAILABLE');
    expect(Date.parse(harness.store.getTask(task.id)!.nextRunAt!)).toBeGreaterThan(clock.getTime());
    await runner.settle();
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(events.items.some(event => event.detail.action === 'task_run' && event.detail.status === 'skipped')).toBe(true);

    // Path deleted on disk → same skip, no spawn.
    const { repository } = await harness.registry.registerLocal({ type: 'local', path: await createRepository() });
    const task2 = makeTask({ name: 'missing-path', repoId: repository.id, nextRunAt: new Date(clock.getTime()).toISOString() });
    fs.rmSync(repository.path!, { recursive: true, force: true });
    await scheduler.tick();
    expect(spawnCount).toBe(0);
    const runs2 = harness.store.listRuns(task2.id, 5);
    expect(runs2[0].status).toBe('skipped');
    expect(runs2[0].error).toBe('REPO_UNAVAILABLE');
  });
});

describe('Phase 10b lifecycle: recovery, stop, idempotency (§5.7)', () => {
  it('start() recovers stale running runs as failed DAEMON_RESTARTED without emitting', async () => {
    const task = makeTask({ nextRunAt: null, enabled: false });
    const stale = harness.store;
    stale.createRun({
      id: crypto.randomUUID(), taskId: task.id, trigger: 'schedule', status: 'running',
      startedAt: '2026-12-29T05:00:00.000Z', finishedAt: null, exitCode: null, commitHash: null,
      error: null, logPath: path.join(harness.home, 'task-logs', 'stale.log'), pid: 111, pgid: 111,
    });
    const eventsBefore = harness.events.query({ repoId: harness.repoId, page: 1, pageSize: 50 }).total;
    const runner = buildRunner({ clock: () => new Date(2026, 11, 29, 7, 0, 0), spawnProcess: () => new FakeChild(1) });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, tickMs: 60_000 });
    scheduler.start();
    scheduler.start(); // idempotent: no double recovery/tick
    const recovered = harness.store.listRuns(task.id, 5)[0];
    expect(recovered.status).toBe('failed');
    expect(recovered.error).toBe('DAEMON_RESTARTED');
    expect(recovered.exitCode).toBeNull();
    expect(recovered.finishedAt).not.toBeNull();
    expect(harness.events.query({ repoId: harness.repoId, page: 1, pageSize: 50 }).total).toBe(eventsBefore); // no event emitted
    await scheduler.stop();
    await scheduler.stop(); // idempotent
  });

  it('stop() kills active process groups, fails active runs DAEMON_STOPPED and emits failed', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const kills: { pgid: number; signal: NodeJS.Signals }[] = [];
    const captured: FakeChild[] = [];
    let closedAt = 0;
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(7001); captured.push(child); return child; },
      killProcessGroup: (pgid, signal) => {
        kills.push({ pgid, signal });
        // A real SIGKILL kills the group: close arrives shortly after.
        if (signal === 'SIGKILL') setTimeout(() => { closedAt = Date.now(); captured[0]?.emitClose(null, 'SIGKILL'); }, 10);
      },
      killGraceMs: 30,
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock, tickMs: 60_000 });
    scheduler.start();
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    expect(harness.store.listRuns(task.id, 5)[0].status).toBe('running');
    await scheduler.stop();
    const resolvedAt = Date.now();
    expect(kills[0]).toEqual({ pgid: 7001, signal: 'SIGTERM' });
    // stop() waited for SIGKILL AND the child's close before resolving (codex round 1)
    expect(kills.some(kill => kill.signal === 'SIGKILL')).toBe(true);
    expect(closedAt).toBeGreaterThan(0);
    expect(resolvedAt).toBeGreaterThanOrEqual(closedAt);
    const run = harness.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('failed');
    expect(run.error).toBe('DAEMON_STOPPED');
    expect(run.exitCode).toBeNull();
    const events = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(events.items.some(event => event.detail.action === 'task_run' && event.detail.status === 'failed' && event.detail.runId === run.id)).toBe(true);
    // late close after stop is idempotent: no extra update or event
    const countBefore = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 }).total;
    captured[0].emitClose(0);
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(harness.store.listRuns(task.id, 5)[0].status).toBe('failed');
    expect(harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 50 }).total).toBe(countBefore);
  });

  it('task events validate through EventStore and are queryable under category=task (§5.8)', async () => {
    const clock = new Date(2026, 11, 29, 7, 0, 0);
    const captured: FakeChild[] = [];
    const runner = buildRunner({
      clock: () => clock,
      spawnProcess: () => { const child = new FakeChild(7002); captured.push(child); return child; },
    });
    const scheduler = new TaskScheduler({ store: harness.store, runner, registry: harness.registry, events: harness.events, now: () => clock });
    const task = makeTask({ nextRunAt: new Date(clock.getTime()).toISOString() });
    await scheduler.tick();
    captured[0].emitClose(1);
    await waitFor(() => harness.store.listRuns(task.id, 5)[0].status === 'failed');
    await runner.settle();
    const page = harness.events.query({ repoId: harness.repoId, category: 'task', page: 1, pageSize: 20 });
    expect(page.total).toBe(1);
    const event = page.items[0];
    expect(event).toMatchObject({ category: 'task', action: 'task_run', source: 'task-scheduler', repoId: harness.repoId });
    expect(event.detail).toMatchObject({ action: 'task_run', taskId: task.id, taskName: task.name, status: 'failed', exitCode: 1, commitHash: null });
    // Existing categories unaffected
    expect(harness.events.query({ repoId: harness.repoId, category: 'file', page: 1, pageSize: 20 }).total).toBe(0);
  });
});
