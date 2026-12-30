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
import { isAgentAvailable, resolveAgentPath, listAgents, AGENT_IDS } from '../src/tasks/agentRegistry';
import { createRepository, temporaryDirectory } from './helpers';

class FakeChild extends EventEmitter {
  pid: number | undefined;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  constructor(pid?: number) { super(); this.pid = pid; }
  emitClose(code: number | null) { this.emit('close', code, null); }
}

interface ApiHarness {
  app: FastifyInstance; home: string; db: AppDatabase; events: EventStore; registry: Registry;
  store: TaskStore; runner: TaskRunner; scheduler: TaskScheduler;
  repoDir: string; repoId: string;
  children: FakeChild[]; spawns: number;
  kills: { pgid: number; signal: NodeJS.Signals }[];
  setSpawn?: (child: FakeChild) => void;
}

let h: ApiHarness;
const cleanups: (() => void)[] = [];
const headers = { host: '127.0.0.1:6500', origin: 'http://127.0.0.1:6500' };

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
  const port = (app.server.address() as { port: number }).port;
  h = { app, home, db, events, registry, store, runner, scheduler, repoDir, repoId: repository.id, children, spawns: 0, kills, setSpawn: undefined };
  void port;
  cleanups.push(() => { void app.close(); events.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(repoDir, { recursive: true, force: true }); });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await new Promise(resolve => setTimeout(resolve, 20));
});

const get = (url: string) => h.app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });
const post = (url: string, payload?: object) => payload === undefined
  ? h.app.inject({ method: 'POST', url, headers })
  : h.app.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: payload as never });
const patch = (url: string, payload: object) => h.app.inject({ method: 'PATCH', url, headers: { ...headers, 'content-type': 'application/json' }, payload: payload as never });
const del = (url: string) => h.app.inject({ method: 'DELETE', url, headers });

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: '每日 AI 资讯', repoId: h.repoId, agent: 'pi', prompt: '你好 {{date}}', cron: '0 8 * * *', ...overrides };
}

describe('Phase 10b task CRUD API (§5.2)', () => {
  it('POST creates a task (201) with computed nextRunAt; rejects bad agent/cron/prompt with 400', async () => {
    const created = await post('/api/tasks', validBody());
    expect(created.statusCode).toBe(201);
    const task = created.json();
    expect(task).toMatchObject({ name: '每日 AI 资讯', repoId: h.repoId, agent: 'pi', prompt: '你好 {{date}}', cron: '0 8 * * *', templateId: null, enabled: true });
    expect(task.nextRunAt).toBeTruthy();
    expect(new Date(task.nextRunAt).getHours()).toBe(8);
    expect((await post('/api/tasks', validBody({ agent: 'evil-agent' }))).statusCode).toBe(400);
    expect((await post('/api/tasks', validBody({ cron: 'not a cron' }))).statusCode).toBe(400);
    expect((await post('/api/tasks', validBody({ cron: '60 * * * *' }))).statusCode).toBe(400);
    expect((await post('/api/tasks', validBody({ prompt: '' }))).statusCode).toBe(400);
    expect((await post('/api/tasks', validBody({ name: '' }))).statusCode).toBe(400);
  });

  it('POST maps repo problems: missing 404, cloud 422, archived 410', async () => {
    expect((await post('/api/tasks', validBody({ repoId: crypto.randomUUID() }))).statusCode).toBe(404);
    const cloud = await h.registry.registerCloud({ type: 'github', remoteUrl: 'https://github.com/o/r', credentialId: 'x' });
    const cloudRes = await post('/api/tasks', validBody({ repoId: cloud.repository.id }));
    expect(cloudRes.statusCode).toBe(422);
    h.registry.archive(h.repoId);
    const archivedRes = await post('/api/tasks', validBody());
    expect(archivedRes.statusCode).toBe(410);
    expect(archivedRes.json().error.code).toBe('REPO_ARCHIVED');
  });

  it('POST with a valid-but-unsatisfiable cron is allowed and yields nextRunAt=null', async () => {
    const created = await post('/api/tasks', validBody({ cron: '0 0 31 2 *' }));
    expect(created.statusCode).toBe(201);
    expect(created.json().nextRunAt).toBeNull();
  });

  it('POST without Origin → 403 (hostOriginGuard)', async () => {
    const response = await h.app.inject({ method: 'POST', url: '/api/tasks', headers: { host: '127.0.0.1:6500', 'content-type': 'application/json' }, payload: validBody() as never });
    expect(response.statusCode).toBe(403);
  });

  it('PATCH recomputes nextRunAt on cron/enabled changes (disabled → null) and still works on archived repos', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    const before = created.nextRunAt;
    const renamed = await patch(`/api/tasks/${created.id}`, { name: '新名字' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe('新名字');
    expect(renamed.json().nextRunAt).toBe(before); // unchanged: neither cron nor enabled changed
    expect(renamed.json().updatedAt).not.toBe(created.updatedAt);
    const recron = await patch(`/api/tasks/${created.id}`, { cron: '0 9 * * *' });
    expect(recron.json().cron).toBe('0 9 * * *');
    expect(recron.json().nextRunAt).not.toBe(before);
    expect(new Date(recron.json().nextRunAt).getHours()).toBe(9);
    const disabled = await patch(`/api/tasks/${created.id}`, { enabled: false });
    expect(disabled.json().enabled).toBe(false);
    expect(disabled.json().nextRunAt).toBeNull();
    const reenabled = await patch(`/api/tasks/${created.id}`, { enabled: true });
    expect(reenabled.json().nextRunAt).not.toBeNull();
    // Archive the repo: PATCH must still succeed (no repo re-validation).
    h.registry.archive(h.repoId);
    const afterArchive = await patch(`/api/tasks/${created.id}`, { name: '归档后改名' });
    expect(afterArchive.statusCode).toBe(200);
    expect(afterArchive.json().name).toBe('归档后改名');
    // Invalid cron on PATCH → 400
    expect((await patch(`/api/tasks/${created.id}`, { cron: 'bad' })).statusCode).toBe(400);
    // Empty PATCH body → 400 (at least one field required)
    expect((await patch(`/api/tasks/${created.id}`, {})).statusCode).toBe(400);
    // Unknown task → 404 TASK_NOT_FOUND
    const missing = await patch(`/api/tasks/${crypto.randomUUID()}`, { name: 'x' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('TASK_NOT_FOUND');
  });

  it('DELETE 204 then GET/run of the deleted task → 404 TASK_NOT_FOUND', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    expect((await del(`/api/tasks/${created.id}`)).statusCode).toBe(204);
    expect((await del(`/api/tasks/${created.id}`)).statusCode).toBe(404);
    expect((await post(`/api/tasks/${created.id}/run`)).statusCode).toBe(404);
    expect((await get(`/api/tasks/${created.id}/runs`)).statusCode).toBe(404);
    expect(h.store.getTask(created.id)).toBeUndefined();
  });

  it('GET /api/tasks lists ascending by createdAt and filters by repoId', async () => {
    const first = (await post('/api/tasks', validBody({ name: 'first' }))).json();
    await new Promise(resolve => setTimeout(resolve, 5));
    const second = (await post('/api/tasks', validBody({ name: 'second' }))).json();
    const list = (await get('/api/tasks')).json();
    expect(list.map((task: { id: string }) => task.id)).toEqual([first.id, second.id]);
    expect((await get(`/api/tasks?repoId=${h.repoId}`)).json()).toHaveLength(2);
    expect((await get(`/api/tasks?repoId=${crypto.randomUUID()}`)).json()).toHaveLength(0);
  });

  it('GET /api/tasks/templates returns the built-in ai-news template', async () => {
    const templates = (await get('/api/tasks/templates')).json();
    expect(templates).toHaveLength(1);
    expect(templates[0]).toMatchObject({ id: 'ai-news', name: '每日 AI 资讯', suggestedCron: '0 8 * * *', defaultAgent: 'pi' });
    expect(templates[0].prompt).toContain('{{date}}');
    expect(templates[0].prompt).toContain('news/{{date}}.md');
  });

  it('GET /api/tasks/agents lists the 15 whitelisted agents with truthful availability (§4.1)', async () => {
    const agents = (await get('/api/tasks/agents')).json();
    expect(agents.map((agent: { id: string }) => agent.id)).toEqual(AGENT_IDS);
    for (const agent of agents) {
      expect(agent.available).toBe(isAgentAvailable(agent.id));
      expect(typeof agent.label).toBe('string');
    }
    expect(agents.find((agent: { id: string }) => agent.id === 'claude').available).toBe(isAgentAvailable('claude'));
    expect(agents.find((agent: { id: string }) => agent.id === 'gemini').available).toBe(isAgentAvailable('gemini'));
    expect(agents.find((agent: { id: string }) => agent.id === 'qoder').available).toBe(isAgentAvailable('qoder'));
  });

  it('GET /api/tasks/cron/preview: valid → next ISO times, invalid → 400, unsatisfiable → 200 {next:[]}', async () => {
    const ok = await get(`/api/tasks/cron/preview?cron=${encodeURIComponent('0 8 * * *')}&count=3`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().next).toHaveLength(3);
    expect(new Date(ok.json().next[0]).getHours()).toBe(8);
    expect(Date.parse(ok.json().next[0])).toBeLessThan(Date.parse(ok.json().next[1]));
    const bad = await get(`/api/tasks/cron/preview?cron=${encodeURIComponent('99 * * * *')}`);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_FAILED');
    const none = await get(`/api/tasks/cron/preview?cron=${encodeURIComponent('0 0 31 2 *')}`);
    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({ next: [] });
    // count default 3, bounds 1..10
    const defaultCount = await get(`/api/tasks/cron/preview?cron=${encodeURIComponent('* * * * *')}`);
    expect(defaultCount.json().next).toHaveLength(3);
    expect((await get(`/api/tasks/cron/preview?cron=${encodeURIComponent('* * * * *')}&count=11`)).statusCode).toBe(400);
  });
});

describe('Phase 10b task run API and delete-while-running (§5.2/§5.7)', () => {
  it('POST /api/tasks/:id/run → 202 {runId}; while running → 409 TASK_RUNNING; runs list shows the run with logTail', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    const run = await post(`/api/tasks/${created.id}/run`);
    expect(run.statusCode).toBe(202);
    const { runId } = run.json();
    expect(runId).toBeTruthy();
    const running = await post(`/api/tasks/${created.id}/run`);
    expect(running.statusCode).toBe(409);
    expect(running.json().error.code).toBe('TASK_RUNNING');
    // Emit stdout + close 0 → success; logTail reflects the log file.
    h.children[0].stdout.emit('data', Buffer.from('agent says hello\n'));
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000) {
      const runs = (await get(`/api/tasks/${created.id}/runs`)).json();
      if (runs[0]?.status === 'success') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const runs = (await get(`/api/tasks/${created.id}/runs`)).json();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: runId, taskId: created.id, trigger: 'manual', status: 'success', exitCode: 0 });
    expect(runs[0].logTail).toContain('agent says hello');
    // limit param validation
    expect((await get(`/api/tasks/${created.id}/runs?limit=0`)).statusCode).toBe(400);
    expect((await get(`/api/tasks/${created.id}/runs?limit=101`)).statusCode).toBe(400);
  });

  it('POST run on an archived repo → 410; cloud repo task → 422', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    h.registry.archive(h.repoId);
    const archived = await post(`/api/tasks/${created.id}/run`);
    expect(archived.statusCode).toBe(410);
    expect(archived.json().error.code).toBe('REPO_ARCHIVED');

    // A task whose repo becomes non-local after creation → 422 on manual run.
    const localRepo = await h.registry.registerLocal({ type: 'local', path: await createRepository() });
    const task2 = (await post('/api/tasks', validBody({ repoId: localRepo.repository.id }))).json();
    // Mutate the repo row type to simulate a non-local repo (registry-backed store).
    const stored = h.registry.get(localRepo.repository.id)!;
    stored.type = 'github';
    h.db.saveRepo(stored);
    const nonLocal = await post(`/api/tasks/${task2.id}/run`);
    expect(nonLocal.statusCode).toBe(422);
    expect(nonLocal.json().error.code).toBe('PATH_NOT_ALLOWED');
  });

  it('delete-while-running: kills the group, marks failed TASK_DELETED, emits failed, deletes rows, late close is idempotent', async () => {
    const created = (await post('/api/tasks', validBody({ name: '运行中删除' }))).json();
    const run = await post(`/api/tasks/${created.id}/run`);
    expect(run.statusCode).toBe(202);
    const { runId } = run.json();
    expect(h.store.hasRunningRun(created.id)).toBe(true);
    const deleted = await del(`/api/tasks/${created.id}`);
    expect(deleted.statusCode).toBe(204);
    expect(h.kills[0]).toEqual({ pgid: h.children[0].pid, signal: 'SIGTERM' });
    // failed event emitted with the pre-delete snapshot
    await h.runner.settle();
    const taskEvents = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 20 });
    const failedEvent = taskEvents.items.find(event => event.detail.action === 'task_run' && event.detail.runId === runId)!;
    expect(failedEvent).toBeTruthy();
    expect(failedEvent.detail).toMatchObject({ action: 'task_run', taskId: created.id, taskName: '运行中删除', status: 'failed', exitCode: null });
    // rows deleted
    expect(h.store.getTask(created.id)).toBeUndefined();
    expect(h.store.listRuns(created.id, 10)).toHaveLength(0);
    expect(h.store.getRun(runId)).toBeUndefined();
    // late close after delete: no crash, no update, no extra event
    const eventCount = h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 }).total;
    h.children[0].emitClose(1);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(h.events.query({ repoId: h.repoId, category: 'task', page: 1, pageSize: 50 }).total).toBe(eventCount);
    expect(h.store.getRun(runId)).toBeUndefined();
  });
});
describe('Phase 10c archived task API rules (§4.1)', () => {
  it('POST returns archived=false, ignores an incoming archived, and GET lists active+inactive+archived', async () => {
    const active = (await post('/api/tasks', validBody({ name: 'active' }))).json();
    expect(active.archived).toBe(false);
    const inactive = (await post('/api/tasks', validBody({ name: 'inactive', enabled: false }))).json();
    const third = (await post('/api/tasks', validBody({ name: 'to-archive' }))).json();
    const arch = await patch(`/api/tasks/${third.id}`, { archived: true });
    expect(arch.statusCode).toBe(200);
    const list = (await get('/api/tasks')).json();
    expect(list.map((task: { id: string }) => task.id)).toEqual([active.id, inactive.id, third.id]);
    expect(list.find((task: { id: string }) => task.id === third.id).archived).toBe(true);
    expect(list.filter((task: { archived: boolean }) => task.archived === true)).toHaveLength(1);
    const sneaky = await post('/api/tasks', validBody({ name: 'sneaky', archived: true }));
    expect(sneaky.statusCode).toBe(201);
    expect(sneaky.json().archived).toBe(false);
  });

  it('PATCH {archived:true} → archived=true + nextRunAt=null (enabled kept); renaming keeps archived/null', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    expect(created.nextRunAt).not.toBeNull();
    const archived = await patch(`/api/tasks/${created.id}`, { archived: true });
    expect(archived.statusCode).toBe(200);
    expect(archived.json()).toMatchObject({ archived: true, nextRunAt: null, enabled: true });
    const renamed = await patch(`/api/tasks/${created.id}`, { name: '归档后改名' });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json()).toMatchObject({ name: '归档后改名', archived: true, nextRunAt: null });
  });

  it('PATCH {archived:false} recomputes nextRunAt by enabled (enabled=true → non-null, false → null)', async () => {
    const created = (await post('/api/tasks', validBody({ enabled: true }))).json();
    await patch(`/api/tasks/${created.id}`, { archived: true });
    const unarchived = await patch(`/api/tasks/${created.id}`, { archived: false });
    expect(unarchived.statusCode).toBe(200);
    expect(unarchived.json()).toMatchObject({ archived: false, enabled: true });
    expect(unarchived.json().nextRunAt).not.toBeNull();

    const disabled = (await post('/api/tasks', validBody({ name: 'disabled', enabled: false }))).json();
    await patch(`/api/tasks/${disabled.id}`, { archived: true });
    expect(disabled.nextRunAt).toBeNull();
    const restored = await patch(`/api/tasks/${disabled.id}`, { archived: false });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ archived: false, enabled: false, nextRunAt: null });
  });

  it('archiving a running task → 409 TASK_RUNNING and the task stays active; archiving works after the run ends', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    expect((await post(`/api/tasks/${created.id}/run`)).statusCode).toBe(202);
    const arch = await patch(`/api/tasks/${created.id}`, { archived: true });
    expect(arch.statusCode).toBe(409);
    expect(arch.json().error.code).toBe('TASK_RUNNING');
    const stored = h.store.getTask(created.id)!;
    expect(stored.archived).toBe(false);
    expect(stored.nextRunAt).not.toBeNull();
    h.children[0].emitClose(0);
    const started = Date.now();
    while (Date.now() - started < 3000 && h.store.listRuns(created.id, 5)[0]?.status === 'running') {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await h.runner.settle();
    expect((await patch(`/api/tasks/${created.id}`, { archived: true })).statusCode).toBe(200);
  });

  it('archived task: POST run → 410 TASK_ARCHIVED (no run created), runs readable, DELETE 204', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    await patch(`/api/tasks/${created.id}`, { archived: true });
    const run = await post(`/api/tasks/${created.id}/run`);
    expect(run.statusCode).toBe(410);
    expect(run.json().error.code).toBe('TASK_ARCHIVED');
    expect(h.store.listRuns(created.id, 10)).toHaveLength(0);
    const runs = await get(`/api/tasks/${created.id}/runs`);
    expect(runs.statusCode).toBe(200);
    expect(runs.json()).toEqual([]);
    expect((await del(`/api/tasks/${created.id}`)).statusCode).toBe(204);
    expect((await get(`/api/tasks/${created.id}/runs`)).statusCode).toBe(404);
  });

  it('archived check precedes TASK_RUNNING on manual run (410 wins)', async () => {
    const created = (await post('/api/tasks', validBody())).json();
    await patch(`/api/tasks/${created.id}`, { archived: true });
    h.store.createRun({
      id: crypto.randomUUID(), taskId: created.id, trigger: 'schedule', status: 'running',
      startedAt: '2026-12-29T05:00:00.000Z', finishedAt: null, exitCode: null, commitHash: null,
      error: null, logPath: path.join(h.home, 'task-logs', 'persisted.log'), pid: 999, pgid: 999,
    });
    const run = await post(`/api/tasks/${created.id}/run`);
    expect(run.statusCode).toBe(410);
    expect(run.json().error.code).toBe('TASK_ARCHIVED');
  });
});

describe('Phase 10c agent probe and constraints (§4.1)', () => {
  it('GET /api/tasks/agents: 5 items, binary/path present, available === (path !== null)', async () => {
    const agents = (await get('/api/tasks/agents')).json();
    expect(agents).toHaveLength(15);
    for (const agent of agents) {
      expect(typeof agent.binary).toBe('string');
      expect(agent.binary.length).toBeGreaterThan(0);
      expect(agent.path === null || typeof agent.path === 'string').toBe(true);
      expect(agent.available).toBe(agent.path !== null);
    }
    expect(agents.map((agent: { binary: string }) => agent.binary))
      .toEqual(['pi', 'codebuddy', 'codex', 'claude', 'opencode', 'gemini', 'cursor-agent', 'goose', 'grok', 'qoder', 'aider', 'traecli', 'zcode', 'copilot', 'kimi']);
    for (const agent of agents) expect(agent.available).toBe(isAgentAvailable(agent.id));
    expect(agents.find((agent: { id: string }) => agent.id === 'qwen')).toBeUndefined();
  });

  it('resolveAgentPath / listAgents: executable found, non-executable file and same-named directory rejected, absolute path', async () => {
    const dir = await temporaryDirectory();
    const piPath = path.join(dir, 'pi');
    fs.writeFileSync(piPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(piPath, 0o755);
    const codexPath = path.join(dir, 'codex');
    fs.writeFileSync(codexPath, '#!/bin/sh\n', { mode: 0o644 });
    fs.chmodSync(codexPath, 0o644);
    fs.mkdirSync(path.join(dir, 'claude'), { recursive: true });

    const resolved = resolveAgentPath('pi', dir);
    expect(resolved).toBe(piPath);
    expect(resolved!.startsWith('/')).toBe(true);
    expect(resolveAgentPath('codex', dir)).toBeNull();
    expect(resolveAgentPath('claude', dir)).toBeNull();
    expect(resolveAgentPath('opencode', dir)).toBeNull();

    const goosePath = path.join(dir, 'goose');
    fs.writeFileSync(goosePath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(goosePath, 0o755);
    const geminiPath = path.join(dir, 'gemini');
    fs.writeFileSync(geminiPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(geminiPath, 0o755);
    const cursorPath = path.join(dir, 'cursor-agent');
    fs.writeFileSync(cursorPath, '#!/bin/sh\n', { mode: 0o644 });
    fs.chmodSync(cursorPath, 0o644);
    // 10e new binaries
    const qoderPath = path.join(dir, 'qoder');
    fs.writeFileSync(qoderPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(qoderPath, 0o755);
    const zcodePath = path.join(dir, 'zcode');
    fs.writeFileSync(zcodePath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(zcodePath, 0o755);
    const copilotPath = path.join(dir, 'copilot');
    fs.writeFileSync(copilotPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(copilotPath, 0o755);
    const kimiPath = path.join(dir, 'kimi');
    fs.writeFileSync(kimiPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(kimiPath, 0o755);
    const traecliPath = path.join(dir, 'traecli');
    fs.writeFileSync(traecliPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(traecliPath, 0o755);
    fs.mkdirSync(path.join(dir, 'trae'), { recursive: true }); // id trae probes binary traecli, not trae/

    const agents = listAgents(dir);
    expect(agents).toHaveLength(15);
    expect(agents.map((agent: { id: string }) => agent.id)).toEqual(AGENT_IDS);
    expect(agents.find((agent: { id: string }) => agent.id === 'pi')).toMatchObject({ binary: 'pi', path: piPath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'codex')).toMatchObject({ binary: 'codex', path: null, available: false });
    expect(agents.find((agent: { id: string }) => agent.id === 'claude')).toMatchObject({ binary: 'claude', path: null, available: false });
    expect(agents.find((agent: { id: string }) => agent.id === 'gemini')).toMatchObject({ binary: 'gemini', path: geminiPath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'goose')).toMatchObject({ binary: 'goose', path: goosePath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'cursor-agent')).toMatchObject({ binary: 'cursor-agent', path: null, available: false });
    expect(agents.find((agent: { id: string }) => agent.id === 'qoder')).toMatchObject({ binary: 'qoder', path: qoderPath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'zcode')).toMatchObject({ binary: 'zcode', path: zcodePath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'copilot')).toMatchObject({ binary: 'copilot', path: copilotPath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'kimi')).toMatchObject({ binary: 'kimi', path: kimiPath, available: true });
    expect(agents.find((agent: { id: string }) => agent.id === 'trae')).toMatchObject({ binary: 'traecli', path: traecliPath, available: true });
    for (const agent of agents) expect(agent.available).toBe(agent.path !== null);
    // non-executable cursor-agent resolves to null via resolveAgentPath too
    expect(resolveAgentPath('cursor-agent', dir)).toBeNull();
    expect(resolveAgentPath('gemini', dir)).toBe(geminiPath);
    expect(resolveAgentPath('trae', dir)).toBe(traecliPath); // trae dir does not count, traecli does
    expect(resolveAgentPath('qwen' as never, dir)).toBeNull(); // removed agent never resolves

    expect(resolveAgentPath('pi', [path.join(dir, 'nope'), dir].join(path.delimiter))).toBe(piPath);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('empty PATH: POST 422, PATCH switch agent 422, PATCH rename 200, PATCH same agent 200, run 422 without a run, agents all unavailable', async () => {
    const originalPath = process.env.PATH;
    const created = (await post('/api/tasks', validBody())).json();
    const other = (await post('/api/tasks', validBody({ name: 'other' }))).json();
    try {
      process.env.PATH = '';
      const agents = (await get('/api/tasks/agents')).json();
      expect(agents).toHaveLength(15);
      for (const agent of agents) {
        expect(agent.available).toBe(false);
        expect(agent.path).toBeNull();
      }
      expect(agents.find((agent: { id: string }) => agent.id === 'qwen')).toBeUndefined();
      const createRes = await post('/api/tasks', validBody({ name: 'nope' }));
      expect(createRes.statusCode).toBe(422);
      expect(createRes.json().error.code).toBe('AGENT_NOT_FOUND');
      // removed agent qwen → schema 400
      const qwenRes = await post('/api/tasks', validBody({ name: 'qwen gone', agent: 'qwen' }));
      expect(qwenRes.statusCode).toBe(400);
      expect(qwenRes.json().error.code).toBe('VALIDATION_FAILED');
      // every new 10e agent unavailable on empty PATH → 422
      for (const newAgent of ['trae', 'zcode', 'qoder', 'copilot', 'kimi'] as const) {
        const res = await post('/api/tasks', validBody({ name: `nope-${newAgent}`, agent: newAgent }));
        expect(res.statusCode).toBe(422);
        expect(res.json().error.code).toBe('AGENT_NOT_FOUND');
      }
      expect(h.store.listTasks()).toHaveLength(2);

      const switched = await patch(`/api/tasks/${created.id}`, { agent: 'gemini' });
      expect(switched.statusCode).toBe(422);
      expect(switched.json().error.code).toBe('AGENT_NOT_FOUND');
      expect(h.store.getTask(created.id)!.agent).toBe(created.agent);
      // each new 10e agent is unavailable on empty PATH → 422
      for (const newAgent of ['trae', 'zcode', 'qoder', 'copilot', 'kimi'] as const) {
        const res = await patch(`/api/tasks/${created.id}`, { agent: newAgent });
        expect(res.statusCode).toBe(422);
        expect(res.json().error.code).toBe('AGENT_NOT_FOUND');
      }
      // qwen left the whitelist → zod schema 400 (not AGENT_NOT_FOUND)
      const qwenSwitch = await patch(`/api/tasks/${created.id}`, { agent: 'qwen' });
      expect(qwenSwitch.statusCode).toBe(400);
      expect(qwenSwitch.json().error.code).toBe('VALIDATION_FAILED');

      const renamed = await patch(`/api/tasks/${created.id}`, { name: '改名' });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json().name).toBe('改名');

      const same = await patch(`/api/tasks/${created.id}`, { agent: created.agent });
      expect(same.statusCode).toBe(200);

      const run = await post(`/api/tasks/${other.id}/run`);
      expect(run.statusCode).toBe(422);
      expect(run.json().error.code).toBe('AGENT_NOT_FOUND');
      expect(h.store.listRuns(other.id, 10)).toHaveLength(0);
    } finally {
      process.env.PATH = originalPath;
    }
    expect((await post(`/api/tasks/${other.id}/run`)).statusCode).toBe(202);
  });
});

describe('Phase 10e legacy qwen rows and qoder install (§4.1)', () => {
  it('legacy qwen row: raw insert + list/get do not crash (codex non-blocking suggestion)', async () => {
    // A historical qwen row (created before 10e removed the agent) must not break reads.
    h.db.db.prepare(`INSERT INTO tasks
      (id,name,repo_id,agent,prompt,cron,template_id,enabled,archived,created_at,updated_at,next_run_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('task-legacy-qwen', '旧 qwen 任务', h.repoId, 'qwen', '旧提示词', '0 8 * * *', null, 1, 0,
        '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', null);
    const listed = h.store.listTasks();
    expect(listed.find(task => task.id === 'task-legacy-qwen')).toBeTruthy(); // raw read, no throw
    expect(h.store.getTask('task-legacy-qwen')!.name).toBe('旧 qwen 任务');
    const list = (await get('/api/tasks')).json();
    expect(list.find((task: { id: string }) => task.id === 'task-legacy-qwen')).toBeTruthy(); // API read ok
    const runs = await get('/api/tasks/task-legacy-qwen/runs');
    expect(runs.statusCode).toBe(200);
    const deleted = await del('/api/tasks/task-legacy-qwen');
    expect(deleted.statusCode).toBe(204); // DELETE by id works regardless of agent validity
  });

  it('executable qoder on PATH: POST agent:qoder → 201 archived:false, run → 202; restores PATH', async () => {
    const dir = await temporaryDirectory();
    const qoderPath = path.join(dir, 'qoder');
    fs.writeFileSync(qoderPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(qoderPath, 0o755);
    const originalPath = process.env.PATH;
    process.env.PATH = dir;
    try {
      const created = await post('/api/tasks', validBody({ name: 'qoder task', agent: 'qoder' }));
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ agent: 'qoder', archived: false });
      expect(created.json().nextRunAt).not.toBeNull();
      const run = await post(`/api/tasks/${created.json().id}/run`);
      expect(run.statusCode).toBe(202);
      expect(h.store.listRuns(created.json().id, 10)).toHaveLength(1);
      const deleted = await del(`/api/tasks/${created.json().id}`);
      expect(deleted.statusCode).toBe(204);
    } finally {
      process.env.PATH = originalPath;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Phase 10d new agent installed via temp PATH (§4.1)', () => {
  it('executable gemini on PATH: POST agent:gemini → 201 archived:false, run → 202; restores PATH', async () => {
    const dir = await temporaryDirectory();
    const geminiPath = path.join(dir, 'gemini');
    fs.writeFileSync(geminiPath, '#!/bin/sh\n', { mode: 0o755 });
    fs.chmodSync(geminiPath, 0o755);
    const originalPath = process.env.PATH;
    process.env.PATH = dir;
    try {
      const created = await post('/api/tasks', validBody({ name: 'gemini task', agent: 'gemini' }));
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ agent: 'gemini', archived: false });
      expect(created.json().nextRunAt).not.toBeNull();
      const run = await post(`/api/tasks/${created.json().id}/run`);
      expect(run.statusCode).toBe(202);
      expect(h.store.listRuns(created.json().id, 10)).toHaveLength(1);
      const deleted = await del(`/api/tasks/${created.json().id}`);
      expect(deleted.statusCode).toBe(204);
    } finally {
      process.env.PATH = originalPath;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
