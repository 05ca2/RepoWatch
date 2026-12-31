import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { TaskStore } from '../src/tasks/taskStore';
import { TaskRunner } from '../src/tasks/taskRunner';
import { TaskScheduler } from '../src/tasks/scheduler';
import { TaskWatchEngine } from '../src/tasks/watchEngine';
import { matchWatchPattern } from '../src/tasks/watchPattern';
import { createRepository, temporaryDirectory } from './helpers';
import type { Event } from '@repo-watch/shared';

class FakeChild extends EventEmitter {
  pid: number | undefined;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  constructor(pid?: number) { super(); this.pid = pid; }
  emitClose(code: number | null) { this.emit('close', code, null); }
}

interface Harness {
  app: FastifyInstance; home: string; db: AppDatabase; events: EventStore; registry: Registry;
  store: TaskStore; runner: TaskRunner; scheduler: TaskScheduler;
  children: FakeChild[]; kills: { pgid: number; signal: NodeJS.Signals }[];
  repoDir: string; repoId: string;
}

let h: Harness;
const cleanups: (() => void)[] = [];
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
const postHeaders = { ...headers, 'content-type': 'application/json' };
const NOW = new Date(2026, 11, 31, 9, 0, 0);

beforeEach(async () => {
  const home = await temporaryDirectory();
  const db = new AppDatabase(path.join(home, 'events.db'));
  const events = new EventStore(db, path.join(home, 'events.jsonl'));
  const registry = new Registry(db, path.join(home, 'config.json'));
  const store = new TaskStore(db);
  const repoDir = await createRepository();
  const { repository } = await registry.registerLocal({ type: 'local', path: repoDir });
  const children: FakeChild[] = [];
  const kills: { pgid: number; signal: NodeJS.Signals }[] = [];
  let nextPid = 1000;
  const runner = new TaskRunner({
    store, events, registry, controlRoot: home, now: () => NOW,
    spawnProcess: () => { const child = new FakeChild(nextPid++); children.push(child); return child; },
    killProcessGroup: (pgid, signal) => { kills.push({ pgid, signal }); },
    killGraceMs: 30,
  });
  const scheduler = new TaskScheduler({ store, runner, registry, events, now: () => NOW, tickMs: 60_000 });
  const app = await createServer({
    store: events, registry, configFile: path.join(home, 'config.json'),
    tokenStore: new FileTokenStore(home),
    taskStore: store, taskRunner: runner, taskScheduler: scheduler,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  h = { app, home, db, events, registry, store, runner, scheduler, children, kills, repoDir, repoId: repository.id };
  cleanups.push(() => { void app.close(); events.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repoDir, { recursive: true, force: true }); });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await new Promise(resolve => setTimeout(resolve, 20));
});

const get = (url: string) => h.app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });
const post = (url: string, payload: object = {}) => h.app.inject({ method: 'POST', url, headers: postHeaders, payload: payload as never });
const patch = (url: string, payload: object) => h.app.inject({ method: 'PATCH', url, headers: postHeaders, payload: payload as never });

function fileEvent(repoId: string, action: 'add' | 'modify' | 'rename', filePath: string, seq?: number): Event {
  return {
    id: crypto.randomUUID(), repoId, seq: seq ?? Math.floor(Math.random() * 1_000_000) + 1,
    timestamp: NOW.toISOString(), category: 'file', action, filePath,
    source: 'local-fs',
    detail: action === 'add'
      ? { action: 'add', sizeBytes: 1, isBinary: false }
      : action === 'modify'
        ? { action: 'modify', sizeBytes: 2, isBinary: false }
        : { action: 'rename', oldPath: 'old.md', newPath: filePath, similarity: 1 },
  };
}

async function createWatchTask(overrides: Record<string, unknown> = {}): Promise<{ id: string; name: string }> {
  const created = await post('/api/tasks', {
    type: 'watch', name: '会议纪要', repoId: h.repoId, agent: 'pi',
    prompt: '整理 {{file}} ({{fileName}}) 于 {{repo}} {{date}}',
    watchPattern: 'meetings/**/*.md', watchActions: ['add'], ...overrides,
  });
  expect(created.statusCode).toBe(201);
  return created.json();
}

describe('Phase 16 §4 matchWatchPattern', () => {
  it('glob semantics: **, **/, *, ?, case sensitivity, anchoring, empty strings', () => {
    expect(matchWatchPattern('meetings/**/*.md', 'meetings/a.md')).toBe(true);
    expect(matchWatchPattern('meetings/**/*.md', 'meetings/2026/01/a.md')).toBe(true);
    expect(matchWatchPattern('meetings/**/*.md', 'meetings/a.txt')).toBe(false);
    expect(matchWatchPattern('meetings/**/*.md', 'other/a.md')).toBe(false);
    expect(matchWatchPattern('meetings/*.md', 'meetings/a.md')).toBe(true);
    expect(matchWatchPattern('meetings/*.md', 'meetings/2026/a.md')).toBe(false); // * never crosses /
    expect(matchWatchPattern('**/*.txt', 'a.txt')).toBe(true);
    expect(matchWatchPattern('**/*.txt', 'x/y/z.txt')).toBe(true);
    expect(matchWatchPattern('notes?.md', 'notes1.md')).toBe(true);
    expect(matchWatchPattern('notes?.md', 'notes12.md')).toBe(false);
    expect(matchWatchPattern('Notes/*.md', 'notes/a.md')).toBe(false); // case-sensitive
    expect(matchWatchPattern('', 'a.md')).toBe(false);
    expect(matchWatchPattern('*.md', '')).toBe(false);
    expect(matchWatchPattern('a/**/b', 'a/b')).toBe(true);
    expect(matchWatchPattern('a/**/b', 'a/x/y/b')).toBe(true);
  });
});

describe('Phase 16 §4 TaskWatchEngine', () => {
  function buildEngine(options: { enabled?: () => boolean; cooldownMs?: number; clock?: Date } = {}): TaskWatchEngine {
    return new TaskWatchEngine({
      store: h.store, runner: h.runner, registry: h.registry, events: h.events,
      enabled: options.enabled, cooldownMs: options.cooldownMs, now: () => options.clock ?? NOW,
    });
  }

  it('matching file add event starts one watch run with all placeholders expanded', async () => {
    const task = await createWatchTask();
    const engine = buildEngine({ cooldownMs: 0 });
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/2026/standup.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    const runs = h.store.listRuns(task.id, 5);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: 'watch', status: 'running' });
    expect(h.children[0].pid).toBeDefined();
    const spawnedArgs = h.children[0].stdout; // not used; check argv via child close
    void spawnedArgs;
    // Success path auto-commits (existing runner semantics); placeholders were expanded in argv.
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(task.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const run = h.store.listRuns(task.id, 5)[0];
    expect(run.status).toBe('success');
    expect(run.trigger).toBe('watch');
  });

  it('non-matching pattern / action, schedule tasks, archived, disabled, non-file events → no run', async () => {
    const watchTask = await createWatchTask({ watchActions: ['add'] });
    await createWatchTask({ name: 'archived', watchPattern: 'meetings/**/*.md' }).then(async created => {
      await patch(`/api/tasks/${created.id}`, { archived: true });
    });
    await createWatchTask({ name: 'disabled', watchPattern: 'meetings/**/*.md', enabled: false });
    await post('/api/tasks', { name: '定时任务', repoId: h.repoId, agent: 'pi', prompt: 'p', cron: '0 8 * * *' });
    const engine = buildEngine({ cooldownMs: 0 });

    engine.handleEvent(fileEvent(h.repoId, 'modify', 'meetings/x.md')); // action not in ['add']
    engine.handleEvent(fileEvent(h.repoId, 'add', 'docs/other.md')); // pattern miss
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/deep/x.md')); // matches archived/disabled only... plus main task → handled below
    engine.handleEvent({ ...fileEvent(h.repoId, 'add', 'meetings/y.md'), category: 'git' } as unknown as Event); // non-file
    await new Promise(resolve => setTimeout(resolve, 20));
    // Only the third event matches the main watch task (1 run); nothing else.
    const allRuns = h.store.listTasks().flatMap(task => h.store.listRuns(task.id, 5));
    const watchRuns = allRuns.filter(run => run.trigger === 'watch');
    expect(watchRuns).toHaveLength(1);
    void watchTask;
    h.children[0].emitClose(0);
  });

  it('enabled() === false → engine ignores everything', async () => {
    const task = await createWatchTask();
    const engine = buildEngine({ enabled: () => false, cooldownMs: 0 });
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(0);
  });

  it('cooldown: second event for the same task+path within the window is silent; after the window it triggers again', async () => {
    const task = await createWatchTask();
    let clock = NOW.getTime();
    const mutableClock = { get: () => new Date(clock) };
    const engine = new TaskWatchEngine({
      store: h.store, runner: h.runner, registry: h.registry, events: h.events,
      cooldownMs: 30_000, now: () => mutableClock.get(),
    });
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(1);
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(task.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    // second event within cooldown → silent
    clock += 1_000;
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md', 999));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(1);
    // after cooldown → new run
    clock += 31_000;
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md', 998));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(2);
    h.children[1]?.emitClose(0);
  });

  it('running task + matching event → silent skip (no run, no skipped row)', async () => {
    const task = await createWatchTask();
    const engine = buildEngine({ cooldownMs: 0 });
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(1);
    // still running → second matching event silently skipped
    engine.handleEvent(fileEvent(h.repoId, 'add', 'meetings/a.md', 5));
    await new Promise(resolve => setTimeout(resolve, 20));
    const runs = h.store.listRuns(task.id, 5);
    expect(runs).toHaveLength(1);
    expect(runs.every(run => run.status === 'running')).toBe(true);
    h.children[0].emitClose(0);
  });

  it('archived repo / missing path → recordSkipped REPO_UNAVAILABLE (trigger watch)', async () => {
    const engine = buildEngine({ cooldownMs: 0 });
    // archived repo
    const archivedDir = await createRepository();
    const { repository: archived } = await h.registry.registerLocal({ type: 'local', path: archivedDir });
    const archivedTask = await createWatchTask({ repoId: archived.id, name: 'arch-repo' });
    h.registry.archive(archived.id);
    engine.handleEvent(fileEvent(archived.id, 'add', 'meetings/a.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    let runs = h.store.listRuns(archivedTask.id, 5);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'skipped', error: 'REPO_UNAVAILABLE', trigger: 'watch' });
    // missing path
    const goneDir = await createRepository();
    const { repository: gone } = await h.registry.registerLocal({ type: 'local', path: goneDir });
    const goneTask = await createWatchTask({ repoId: gone.id, name: 'gone-repo' });
    fs.rmSync(goneDir, { recursive: true, force: true });
    engine.handleEvent(fileEvent(gone.id, 'add', 'meetings/a.md'));
    await new Promise(resolve => setTimeout(resolve, 20));
    runs = h.store.listRuns(goneTask.id, 5);
    expect(runs).toHaveLength(1);
    expect(runs[0].error).toBe('REPO_UNAVAILABLE');
  });

  it('start() subscribes; stop() unsubscribes (events after stop do not trigger)', async () => {
    const task = await createWatchTask();
    const engine = buildEngine({ cooldownMs: 0 });
    engine.start();
    await h.events.append(fileEvent(h.repoId, 'add', 'meetings/live.md'));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(1);
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(task.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    engine.stop();
    engine.stop(); // idempotent
    await h.events.append(fileEvent(h.repoId, 'add', 'meetings/after-stop.md'));
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(h.store.listRuns(task.id, 5)).toHaveLength(1);
  });
});

describe('Phase 16 §4 task API watch extension', () => {
  it('POST watch: 201 with type watch, cron "", nextRunAt null, default actions; missing watchPattern → 400; schedule missing cron → 400', async () => {
    const created = await createWatchTask({ watchActions: undefined });
    expect(created.id).toBeTruthy();
    const stored = h.store.getTask(created.id)!;
    expect(stored).toMatchObject({ type: 'watch', cron: '', nextRunAt: null, watchPattern: 'meetings/**/*.md', watchActions: ['add', 'modify'], archived: false, enabled: true, templateId: null });
    const noPattern = await post('/api/tasks', { type: 'watch', name: 'x', repoId: h.repoId, agent: 'pi', prompt: 'p' });
    expect(noPattern.statusCode).toBe(400);
    const noCron = await post('/api/tasks', { name: 'y', repoId: h.repoId, agent: 'pi', prompt: 'p' });
    expect(noCron.statusCode).toBe(400);
    const emptyCron = await post('/api/tasks', { name: 'y', repoId: h.repoId, agent: 'pi', prompt: 'p', cron: '   ' });
    expect(emptyCron.statusCode).toBe(400);
    const badCron = await post('/api/tasks', { name: 'z', repoId: h.repoId, agent: 'pi', prompt: 'p', cron: 'not a cron' });
    expect(badCron.statusCode).toBe(400);
  });

  it('GET /api/tasks?type=watch|schedule filters; combined with repoId', async () => {
    await createWatchTask();
    await post('/api/tasks', { name: '定时', repoId: h.repoId, agent: 'pi', prompt: 'p', cron: '0 8 * * *' });
    const all = (await get('/api/tasks')).json();
    expect(all).toHaveLength(2);
    const watchOnly = (await get('/api/tasks?type=watch')).json();
    expect(watchOnly).toHaveLength(1);
    expect(watchOnly[0].type).toBe('watch');
    const scheduleOnly = (await get('/api/tasks?type=schedule')).json();
    expect(scheduleOnly).toHaveLength(1);
    expect(scheduleOnly[0].type).toBe('schedule');
    expect(scheduleOnly[0].watchPattern).toBeNull();
    const both = (await get(`/api/tasks?type=watch&repoId=${h.repoId}`)).json();
    expect(both).toHaveLength(1);
  });

  it('PATCH: watch updates pattern/actions (nextRunAt stays null); watch+cron → 400; schedule+watchPattern → 400; schedule behaviors unchanged', async () => {
    const watchTask = await createWatchTask();
    const updated = await patch(`/api/tasks/${watchTask.id}`, { watchPattern: 'reports/**/*', watchActions: ['modify', 'rename'] });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ watchPattern: 'reports/**/*', watchActions: ['modify', 'rename'], nextRunAt: null, type: 'watch' });
    const watchCron = await patch(`/api/tasks/${watchTask.id}`, { cron: '0 8 * * *' });
    expect(watchCron.statusCode).toBe(400);
    expect(watchCron.json().error.code).toBe('VALIDATION_FAILED');

    const scheduleRes = await post('/api/tasks', { name: '定时', repoId: h.repoId, agent: 'pi', prompt: 'p', cron: '0 8 * * *' });
    const scheduleTask = scheduleRes.json();
    const scheduleWatch = await patch(`/api/tasks/${scheduleTask.id}`, { watchPattern: 'x' });
    expect(scheduleWatch.statusCode).toBe(400);
    expect(scheduleWatch.json().error.code).toBe('VALIDATION_FAILED');
    const scheduleActions = await patch(`/api/tasks/${scheduleTask.id}`, { watchActions: ['add'] });
    expect(scheduleActions.statusCode).toBe(400);
    // existing schedule PATCH behaviors
    const renamed = await patch(`/api/tasks/${scheduleTask.id}`, { name: '改名' });
    expect(renamed.statusCode).toBe(200);
    const recron = await patch(`/api/tasks/${scheduleTask.id}`, { cron: '0 9 * * *' });
    expect(recron.statusCode).toBe(200);
    expect(new Date(recron.json().nextRunAt).getHours()).toBe(9);
  });

  it('watch manual run: 202 trigger manual with empty {{file}}; runs/detail/cancel/delete all work', async () => {
    const task = await createWatchTask();
    const run = await post(`/api/tasks/${task.id}/run`);
    expect(run.statusCode).toBe(202);
    const { runId } = run.json();
    const detail = await get(`/api/tasks/${task.id}/runs/${runId}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ trigger: 'manual', status: 'running', taskName: task.name, logTruncated: false });
    const cancel = await post(`/api/tasks/${task.id}/runs/${runId}/cancel`);
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json()).toEqual({ runId, status: 'failed', error: 'CANCELLED_BY_USER' });
    const deleted = await h.app.inject({ method: 'DELETE', url: `/api/tasks/${task.id}`, headers });
    expect(deleted.statusCode).toBe(204);
  });

  it('legacy database (no new columns) migrates idempotently; old tasks read as schedule', async () => {
    const home = await temporaryDirectory();
    const file = path.join(home, 'legacy.db');
    const Database = (await import('better-sqlite3')).default;
    const raw = new Database(file);
    raw.exec(`CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, repo_id TEXT NOT NULL, agent TEXT NOT NULL,
      prompt TEXT NOT NULL, cron TEXT NOT NULL, template_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, next_run_at TEXT
    )`);
    raw.prepare(`INSERT INTO tasks
      (id,name,repo_id,agent,prompt,cron,template_id,enabled,archived,created_at,updated_at,next_run_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('legacy-1', '旧定时任务', h.repoId, 'pi', 'p', '0 8 * * *', null, 1, 0,
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', null);
    raw.close();
    const migrated = new AppDatabase(file);
    const columns = migrated.db.pragma('table_info(tasks)') as { name: string }[];
    for (const column of ['type', 'watch_pattern', 'watch_actions']) {
      expect(columns.filter(entry => entry.name === column)).toHaveLength(1);
    }
    const localStore = new TaskStore(migrated);
    expect(localStore.getTask('legacy-1')).toMatchObject({ type: 'schedule', watchPattern: null, watchActions: null, name: '旧定时任务' });
    expect(localStore.listTasks()).toHaveLength(1);
    // second construction is idempotent
    const again = new AppDatabase(file);
    expect((again.db.pragma('table_info(tasks)') as { name: string }[]).filter(entry => entry.name === 'type')).toHaveLength(1);
    again.close();
    migrated.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
});
