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
import { createRepository, temporaryDirectory } from './helpers';

class FakeChild extends EventEmitter {
  pid: number | undefined;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  constructor(pid?: number) { super(); this.pid = pid; }
  emitClose(code: number | null) { this.emit('close', code, null); }
}

let h: {
  app: FastifyInstance; home: string; events: EventStore; registry: Registry;
  store: TaskStore; runner: TaskRunner; scheduler: TaskScheduler;
  repoDir: string; repoId: string; children: FakeChild[]; kills: { pgid: number; signal: NodeJS.Signals }[];
};
const cleanups: (() => void)[] = [];
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };
const postHeaders = { ...headers, 'content-type': 'application/json' };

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
    store, events, registry, controlRoot: home,
    spawnProcess: () => { const child = new FakeChild(nextPid++); children.push(child); return child; },
    killProcessGroup: (pgid, signal) => { kills.push({ pgid, signal }); },
    killGraceMs: 30,
  });
  const scheduler = new TaskScheduler({ store, runner, registry, events, tickMs: 60_000 });
  const app = await createServer({
    store: events, registry, configFile: path.join(home, 'config.json'),
    tokenStore: new FileTokenStore(home),
    taskStore: store, taskRunner: runner, taskScheduler: scheduler,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  h = { app, home, events, registry, store, runner, scheduler, repoDir, repoId: repository.id, children, kills };
  cleanups.push(() => { void app.close(); events.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repoDir, { recursive: true, force: true }); });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await new Promise(resolve => setTimeout(resolve, 20));
});

const get = (url: string) => h.app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });
const post = (url: string, payload: object = {}) => h.app.inject({ method: 'POST', url, headers: postHeaders, payload: payload as never });

async function createTask(): Promise<{ id: string; name: string }> {
  const created = await post('/api/tasks', { name: '每日资讯', repoId: h.repoId, agent: 'pi', prompt: '你好 {{date}}', cron: '0 8 * * *' });
  expect(created.statusCode).toBe(201);
  return created.json();
}

describe('Phase 13 §4 GET /api/tasks/:id/runs/:runId', () => {
  it('returns TaskRunDetail with taskName, all TaskRun fields, log; logTail still 2000-char rule', async () => {
    const task = await createTask();
    const run = await post(`/api/tasks/${task.id}/run`);
    const { runId } = run.json();
    h.children[0].stdout.emit('data', Buffer.from('详情日志内容\n第二行\n'));
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(task.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const response = await get(`/api/tasks/${task.id}/runs/${runId}`);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.taskName).toBe(task.name);
    expect(body).toMatchObject({ id: runId, taskId: task.id, status: 'success', exitCode: 0, logTruncated: false });
    expect(body.log).toContain('详情日志内容');
    expect(body.logTail).toContain('详情日志内容');
    expect(body.startedAt).toBeTruthy();
    expect(body.finishedAt).toBeTruthy();
  });

  it('404 TASK_NOT_FOUND for a missing task; 404 RUN_NOT_FOUND for a missing run or a run of another task', async () => {
    const missingTask = await get(`/api/tasks/${crypto.randomUUID()}/runs/${crypto.randomUUID()}`);
    expect(missingTask.statusCode).toBe(404);
    expect(missingTask.json().error.code).toBe('TASK_NOT_FOUND');
    const task = await createTask();
    const missingRun = await get(`/api/tasks/${task.id}/runs/${crypto.randomUUID()}`);
    expect(missingRun.statusCode).toBe(404);
    expect(missingRun.json().error.code).toBe('RUN_NOT_FOUND');
    // a run belonging to a different task
    const other = await createTask();
    const run = await post(`/api/tasks/${other.id}/run`);
    const { runId } = run.json();
    const cross = await get(`/api/tasks/${task.id}/runs/${runId}`);
    expect(cross.statusCode).toBe(404);
    expect(cross.json().error.code).toBe('RUN_NOT_FOUND');
    h.children[0].emitClose(0);
  });

  it('log truncation: exactly the last 200,000 chars, logTruncated=true, no U+FFFD from byte-window splits', async () => {
    const task = await createTask();
    const run = await post(`/api/tasks/${task.id}/run`);
    const { runId } = run.json();
    const row = h.store.getRun(runId)!;
    // >800,000 bytes starting mid-multibyte-character, with a distinct tail marker.
    const big = '中'.repeat(400_000) + 'TAIL标记END';
    fs.writeFileSync(row.logPath, big, { mode: 0o600 });
    const response = await get(`/api/tasks/${task.id}/runs/${runId}`);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.logTruncated).toBe(true);
    expect(body.log.length).toBeLessThanOrEqual(200_000);
    expect(body.log.endsWith('TAIL标记END')).toBe(true);
    expect(body.log).not.toContain('\uFFFD');
    expect(body.log).toContain('中');
    // short log → not truncated
    fs.writeFileSync(row.logPath, 'short log\n', { mode: 0o600 });
    const short = (await get(`/api/tasks/${task.id}/runs/${runId}`)).json();
    expect(short.logTruncated).toBe(false);
    expect(short.log).toBe('short log\n');
    // missing log file → empty, not truncated, no throw
    fs.rmSync(row.logPath, { force: true });
    const missing = (await get(`/api/tasks/${task.id}/runs/${runId}`)).json();
    expect(missing.log).toBe('');
    expect(missing.logTruncated).toBe(false);
    h.children[0].emitClose(0);
  });
});

describe('Phase 13 §4 POST /api/tasks/:id/runs/:runId/cancel', () => {
  it('running run: 200 {runId,status:failed,error:CANCELLED_BY_USER}; SIGTERM sent; row failed with finishedAt; task_run event emitted', async () => {
    const task = await createTask();
    const run = await post(`/api/tasks/${task.id}/run`);
    const { runId } = run.json();
    const eventsBefore = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 }).total;
    const cancelled = await post(`/api/tasks/${task.id}/runs/${runId}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ runId, status: 'failed', error: 'CANCELLED_BY_USER' });
    expect(h.kills[0]).toEqual({ pgid: h.children[0].pid, signal: 'SIGTERM' });
    const row = h.store.getRun(runId)!;
    expect(row).toMatchObject({ status: 'failed', error: 'CANCELLED_BY_USER', exitCode: null, commitHash: null });
    expect(row.finishedAt).not.toBeNull();
    await h.runner.settle();
    const taskEvents = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 });
    expect(taskEvents.total).toBe(eventsBefore + 1);
    expect(taskEvents.items[taskEvents.items.length - 1].detail).toMatchObject({ action: 'task_run', status: 'failed', runId });
    // task fields untouched; re-run allowed immediately
    const stored = h.store.getTask(task.id)!;
    expect(stored.nextRunAt).not.toBeNull();
    expect(stored.enabled).toBe(true);
    expect(stored.archived).toBe(false);
    const again = await post(`/api/tasks/${task.id}/run`);
    expect(again.statusCode).toBe(202);
    h.children[1].emitClose(0);
  });

  it('already-terminal run → 409 RUN_NOT_RUNNING; missing task/run → 404; no Origin → 403', async () => {
    const task = await createTask();
    const run = await post(`/api/tasks/${task.id}/run`);
    const { runId } = run.json();
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(task.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const notRunning = await post(`/api/tasks/${task.id}/runs/${runId}/cancel`);
    expect(notRunning.statusCode).toBe(409);
    expect(notRunning.json().error.code).toBe('RUN_NOT_RUNNING');
    const missingTask = await post(`/api/tasks/${crypto.randomUUID()}/runs/${crypto.randomUUID()}/cancel`);
    expect(missingTask.statusCode).toBe(404);
    expect(missingTask.json().error.code).toBe('TASK_NOT_FOUND');
    const missingRun = await post(`/api/tasks/${task.id}/runs/${crypto.randomUUID()}/cancel`);
    expect(missingRun.statusCode).toBe(404);
    expect(missingRun.json().error.code).toBe('RUN_NOT_FOUND');
    const noOrigin = await h.app.inject({ method: 'POST', url: `/api/tasks/${task.id}/runs/${runId}/cancel`, headers: { host: '127.0.0.1:6500', 'content-type': 'application/json' }, payload: {} });
    expect(noOrigin.statusCode).toBe(403);
  });

  it('orphan running row (no live process): cancel → 200, row failed/CANCELLED_BY_USER, event appended', async () => {
    const task = await createTask();
    const runId = crypto.randomUUID();
    const logPath = path.join(h.home, 'task-logs', `${runId}.log`);
    fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(logPath, '', { mode: 0o600 });
    h.store.createRun({
      id: runId, taskId: task.id, trigger: 'schedule', status: 'running',
      startedAt: '2026-12-24T05:00:00.000Z', finishedAt: null, exitCode: null, commitHash: null,
      error: null, logPath, pid: 999, pgid: 999,
    });
    const eventsBefore = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 }).total;
    const cancelled = await post(`/api/tasks/${task.id}/runs/${runId}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toEqual({ runId, status: 'failed', error: 'CANCELLED_BY_USER' });
    expect(h.kills).toHaveLength(0); // no live process → no kill
    const row = h.store.getRun(runId)!;
    expect(row).toMatchObject({ status: 'failed', error: 'CANCELLED_BY_USER', exitCode: null, commitHash: null });
    expect(row.finishedAt).not.toBeNull();
    await h.runner.settle();
    const taskEvents = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 });
    expect(taskEvents.total).toBe(eventsBefore + 1);
  });
});
