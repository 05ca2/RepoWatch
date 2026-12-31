import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { EventQuerySchema, RegisterRepositoryBodySchema, type Event } from '@repo-watch/shared';
import type { EventStore } from '../store/eventStore';
import type { Registry } from '../registry';
import { CredentialStore } from '../services/credentials';
import { listFiles, openFile } from '../services/fileService';
import { gitHistory } from '../services/gitHistory';
import { ApiError, cloudApiError, errorCode, hostOriginGuard } from './security';
import { WebhookSecretStore } from '../cloud/webhookSecret';
import { registerWebhookRoutes, webhookConfigResponse } from '../cloud/webhook';
import { WebhookDeliveryStore } from '../cloud/webhookDeliveryStore';
import type { WebhookDeliveryOutcome, WebhookDeliveryPlatform } from '@repo-watch/shared';
import { CloudHttpError, type FetchLike } from '../cloud/cloudClient';
import { TokenStore, TokenStoreUnavailable, selectTokenStore } from '../secrets/tokenStore';
import { MirrorManager } from '../mirror/mirrorManager';
import { checkStarred } from '../cloud/github';
import { KeychainTokenStore } from '../secrets/keychainStore';
import { FileTokenStore } from '../secrets/fileTokenStore';
import { listGithubRepos } from '../cloud/github';
import { listGitlabRepos } from '../cloud/gitlab';
import { sseHub } from './sse';
import { CreateTaskBodySchema, UpdateTaskBodySchema, TaskTypeSchema, UpdateAutomationSettingsBodySchema, type Task, type TaskRun, type AutomationSettings } from '@repo-watch/shared';
import { AutomationSettingsStore } from '../store/settingsStore';
import { TaskStore, readLogTail, readLogDetail } from '../tasks/taskStore';
import { TaskRunner } from '../tasks/taskRunner';
import { TaskScheduler } from '../tasks/scheduler';
import { parseCron, nextRuns } from '../tasks/cron';
import { listAgents, isAgentAvailable } from '../tasks/agentRegistry';
import { listTemplates } from '../tasks/templates';

export interface HttpServices {
  store: EventStore; registry: Registry; configFile: string;
  /** Phase 9 §3.1: injectable token store; defaults to probe→keychain/file. */
  tokenStore?: TokenStore;
  /** Phase 10a: injectable mirror manager (tests). Created lazily otherwise. */
  mirrorManager?: MirrorManager;
  /** Phase 10b: task stack. createServer only wires routes — it never starts/stops the scheduler. */
  taskStore?: TaskStore;
  taskRunner?: TaskRunner;
  taskScheduler?: TaskScheduler;
  watcherState?: (id: string) => 'running' | 'stopped' | 'error';
  frontendDist?: string;
  heartbeatMs?: number;
  /** Phase 12: injectable clock for /api/stats/overview (tests freeze local time). */
  now?: () => Date;
  /** Phase 16 §3.6: automation settings store + change callback (daemon wiring). */
  automationSettings?: AutomationSettingsStore;
  onAutomationSettingsChanged?: (settings: AutomationSettings) => void;
  onRepositoryStart?: (id: string) => Promise<void>;
  onRepositoryStop?: (id: string) => Promise<void>;
  onCredentialDeleted?: (platform: 'github' | 'gitlab') => Promise<void>;
  transport?: FetchLike;
}
const idSchema = z.string().uuid();
const credentialBody = z.object({ platform: z.enum(['github', 'gitlab']), token: z.string().min(1) });

// Phase 12 §3.2: read-only search & overview stats.
const SearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});
const OverviewQuerySchema = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});

/** Case-insensitive substring match; LIKE wildcards are literal (we use JS matching, not SQL LIKE). */
function containsIgnoreCase(haystack: string, needle: string): boolean {
  return haystack.toLowerCase().includes(needle.toLowerCase());
}

/** Zero-padded local date (YYYY-MM-DD) for a Date in the server's local timezone. */
function localDateKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function registerOverviewRoutes(app: FastifyInstance, services: HttpServices, taskStore: TaskStore): void {
  const now = services.now ?? (() => new Date());
  // §3.2.1 GET /api/search — read-only cross-repo/task/event substring search.
  app.get('/api/search', async request => {
    const { q, limit } = SearchQuerySchema.parse(request.query);
    const trimmed = q.trim();
    const repos = services.registry.list(true).filter(repo =>
      containsIgnoreCase(repo.name, trimmed)
      || containsIgnoreCase(repo.path ?? '', trimmed)
      || containsIgnoreCase(repo.remoteUrl ?? '', trimmed)
    ).slice(0, limit);
    const tasks = taskStore.listTasks().filter(task =>
      containsIgnoreCase(task.name, trimmed) || containsIgnoreCase(task.prompt, trimmed)
    ).slice(0, limit);
    // Whole-store event scan (includes archived repos): match against action,
    // file_path and the JSON detail text; newest (seq DESC) first.
    const events: Event[] = [];
    const rows = services.store.database.db.prepare('SELECT event FROM events ORDER BY seq DESC').all() as { event: string }[];
    for (const row of rows) {
      const event = JSON.parse(row.event) as Event;
      const detailText = JSON.stringify(event.detail);
      if (containsIgnoreCase(event.action, trimmed)
        || containsIgnoreCase(event.filePath ?? '', trimmed)
        || containsIgnoreCase(detailText, trimmed)) {
        events.push(event);
        if (events.length >= limit) break;
      }
    }
    return { query: trimmed, repos, tasks, events };
  });

  // §3.2.2 GET /api/stats/overview — read-only dashboard aggregates.
  app.get('/api/stats/overview', async request => {
    const { days } = OverviewQuerySchema.parse(request.query);
    const current = now();
    const todayStart = new Date(current.getFullYear(), current.getMonth(), current.getDate());
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);
    const start = new Date(todayStart);
    start.setDate(start.getDate() - (days - 1));

    const totals = { total: 0, file: 0, git: 0, cloud: 0, task: 0 };
    const dailyCounts = new Map<string, number>();
    for (let index = 0; index < days; index++) {
      const day = new Date(start);
      day.setDate(day.getDate() + index);
      dailyCounts.set(localDateKey(day), 0);
    }
    const perRepo = new Map<string, number>();
    const allRows = services.store.database.db.prepare('SELECT timestamp, category, repo_id FROM events').all() as
      { timestamp: string; category: string; repo_id: string }[];
    for (const row of allRows) {
      const category = row.category as 'file' | 'git' | 'cloud' | 'task';
      totals.total += 1;
      totals[category] += 1;
      perRepo.set(row.repo_id, (perRepo.get(row.repo_id) ?? 0) + 1);
      const timestamp = Date.parse(row.timestamp);
      if (timestamp >= start.getTime() && timestamp < tomorrowStart.getTime()) {
        const key = localDateKey(new Date(timestamp));
        if (dailyCounts.has(key)) dailyCounts.set(key, (dailyCounts.get(key) ?? 0) + 1);
      }
    }
    const daily = [...dailyCounts.entries()].map(([date, count]) => ({ date, count }));
    const topRepos = [...perRepo.entries()]
      .map(([repoId, count]) => ({ repoId, count, name: services.registry.get(repoId)?.name ?? repoId }))
      .sort((a, b) =>
        b.count - a.count
        || a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base', numeric: true })
        || a.repoId.localeCompare(b.repoId)
      )
      .slice(0, 5)
      .map(({ repoId, name, count }) => ({ repoId, name, count }));
    return { days, totals, daily, topRepos };
  });
}

function attachment(reply: FastifyReply, filename: string): void {
  reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(filename))}`);
}

export async function createServer(services: HttpServices): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  // Phase 9 §3.1: probe() decides keychain vs 0600 file fallback. Callers may
  // inject a TokenStore (tests / daemon-managed migration); the default builds
  // one here. Note: daemon-managed migration passes its already-selected store.
  const tokenStore = services.tokenStore ?? await selectTokenStore(new KeychainTokenStore(), new FileTokenStore(path.dirname(services.configFile)));
  const credentials = new CredentialStore(services.configFile, tokenStore);
  // Phase 10a §3.1: mirrors live under the control home (700).
  // Phase 10a §3.1: mirrors live under the control home; tests pass configFile
  // inside their temp home, so the default root follows the config location.
  const mirrorManager = services.mirrorManager ?? new MirrorManager({ controlRoot: path.dirname(services.configFile) });
  // Phase 10b §3.5: createServer wires the task stack for routes only. Defaults
  // exist for tests/routes; production passes daemon-owned instances, and this
  // function never calls scheduler.start()/stop() (no double start).
  const taskStore = services.taskStore ?? new TaskStore(services.store.database);
  const taskRunner = services.taskRunner ?? new TaskRunner({
    store: taskStore, events: services.store, registry: services.registry,
    controlRoot: path.dirname(services.configFile),
  });
  const taskScheduler = services.taskScheduler ?? new TaskScheduler({
    store: taskStore, runner: taskRunner, registry: services.registry, events: services.store,
  });
  (app as unknown as { taskScheduler: TaskScheduler }).taskScheduler = taskScheduler;
  const webhookSecrets = new WebhookSecretStore(tokenStore);
  // Phase 13 §3.2.3: delivery history store (summaries only, best-effort writes).
  const webhookDeliveries = new WebhookDeliveryStore(services.store.database);
  const transport: FetchLike = services.transport ?? { fetch: globalThis.fetch, now: () => Date.now() };
  const hub = sseHub(services.store);
  const heartbeat = setInterval(() => hub.heartbeat(), services.heartbeatMs ?? 15_000);
  heartbeat.unref();
  app.addHook('onRequest', hostOriginGuard);
  app.setErrorHandler((error, _request, reply) => {
    const apiError = errorCode(error);
    void reply.code(apiError.statusCode).type('application/json; charset=utf-8').send({ error: { code: apiError.code, message: apiError.message, ...(apiError.details ? { details: apiError.details } : {}) } });
  });
  app.addHook('onClose', async () => { clearInterval(heartbeat); hub.close(); });

  function repo(id: string, allowArchived = true) {
    const parsed = idSchema.parse(id);
    const repository = services.registry.get(parsed);
    if (!repository) throw new ApiError(404, 'REPO_NOT_FOUND', 'Repository not found');
    if (!allowArchived && repository.archived) throw new ApiError(410, 'REPO_ARCHIVED', 'Repository is archived');
    return repository;
  }
  /** Phase 10a §3.2: local → repo.path; cloud → mirror dir (after state guard). */
  function fileRoot(id: string): { repository: ReturnType<typeof repo>; root: string } {
    const repository = repo(id, false);
    if (repository.type === 'local') {
      if (!repository.path) throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a local repository');
      return { repository, root: repository.path };
    }
    const mirror = mirrorManager.status(repository.id);
    if (mirror.status === 'syncing') throw new ApiError(409, 'MIRROR_SYNCING', 'Mirror is syncing, please retry shortly');
    if (mirror.status === 'error') throw new ApiError(502, 'MIRROR_ERROR', mirror.message ?? 'Mirror is unavailable');
    return { repository, root: mirrorManager.dirFor(repository.id) };
  }

  app.get('/api/repos', async request => services.registry.list((request.query as { includeArchived?: string }).includeArchived === '1'));
  app.post('/api/repos', async (request, reply) => {
    const body = RegisterRepositoryBodySchema.parse(request.body);
    if (body.type !== 'local' && !(await credentials.has(body.credentialId))) throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found');
    // Never send a token to a platform it was not issued for.
    if (body.type !== 'local' && (await credentials.platformOf(body.credentialId)) !== body.type) throw new ApiError(400, 'VALIDATION_FAILED', 'Credential platform does not match repository type');
    const result = body.type === 'local' ? await services.registry.registerLocal(body) : await services.registry.registerCloud(body);
    // Phase 10a §3.1: cloud registration kicks off an async mirror clone.
    if (body.type !== 'local') void mirrorManager.ensureMirror(result.repository.id, result.repository.remoteUrl ?? body.remoteUrl).catch(() => undefined);
    await services.onRepositoryStart?.(result.repository.id);
    return reply.code(result.restored ? 200 : 201).send(result.repository);
  });
  app.post('/api/repos/scan', async request => services.registry.scan(z.object({ parentPath: z.string() }).parse(request.body).parentPath));
  app.delete('/api/repos/:id', async (request, reply) => {
    const repository = repo((request.params as { id: string }).id);
    services.registry.archive(repository.id);
    await services.onRepositoryStop?.(repository.id);
    return reply.code(204).send();
  });
  app.get('/api/repos/:id/events', async request => {
    const repository = repo((request.params as { id: string }).id);
    const query = EventQuerySchema.parse(request.query);
    return services.store.query({ ...query, repoId: repository.id });
  });
  app.get('/api/events/stream', async (request, reply) => {
    const last = request.headers['last-event-id'];
    await hub.connect(reply, Array.isArray(last) ? last[0] : last);
    return reply;
  });

  app.get('/api/repos/:id/files', async request => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string().optional() }).parse(request.query);
    return listFiles(root, query.path);
  });
  app.get('/api/repos/:id/file', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string() }).parse(request.query);
    const file = await openFile(root, query.path, true);
    reply.type(file.mime!).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', 'sandbox');
    return reply.send(fs.createReadStream(file.path));
  });
  app.get('/api/repos/:id/file/download', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string() }).parse(request.query);
    const file = await openFile(root, query.path, false);
    reply.type('application/octet-stream').header('X-Content-Type-Options', 'nosniff'); attachment(reply, file.path);
    return reply.send(fs.createReadStream(file.path));
  });
  app.get('/api/repos/:id/file/history', async (request, reply) => {
    const { root } = fileRoot((request.params as { id: string }).id);
    const query = z.object({ path: z.string(), ref: z.string().regex(/^[0-9a-f]{40}$/), download: z.string().optional() }).parse(request.query);
    const file = await gitHistory(root, query.ref, query.path, query.download !== '1');
    if (query.download === '1') { reply.type('application/octet-stream'); attachment(reply, query.path); }
    else reply.type(file.mime!).header('Content-Security-Policy', 'sandbox');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(file.content);
  });

  app.get('/api/cloud/repos', async request => {
    const { platform } = z.object({ platform: z.enum(['github', 'gitlab']) }).parse(request.query);
    let token: string | null;
    try { token = await credentials.getTokenForPlatform(platform); }
    catch (error) { if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable'); throw error; }
    if (!token) throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'No credential for this platform');
    try {
      return platform === 'github' ? await listGithubRepos(transport, token) : await listGitlabRepos(transport, token);
    } catch (error) {
      if (error instanceof CloudHttpError) throw cloudApiError(error);
      if ((error as Error).message === 'CLOUD_URL_NOT_ALLOWED') throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Upstream returned a URL outside the allowlist');
      throw error;
    }
  });
  app.post('/api/credentials', async (request, reply) => {
    const body = credentialBody.parse(request.body);
    try { return reply.code(201).send(await credentials.create(body.platform, body.token)); }
    catch (error) {
      if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable');
      throw error;
    }
  });
  app.get('/api/credentials', async () => credentials.list());
  app.delete('/api/credentials/:id', async (request, reply) => {
    const id = idSchema.parse((request.params as { id: string }).id);
    let platform: 'github' | 'gitlab' | undefined;
    try { platform = await credentials.platformOf(id); await credentials.delete(id); }
    catch (error) {
      if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable');
      throw error;
    }
    // A deleted credential must stop every poller that depended on it.
    if (platform) await services.onCredentialDeleted?.(platform);
    return reply.code(204).send();
  });
  const startedAt = Date.now();
  app.get('/api/status', async () => ({
    uptime: Math.floor((Date.now() - startedAt) / 1000),
    repos: services.registry.list().map(repository => ({ id: repository.id, lastSyncedAt: repository.lastSyncedAt, watcherState: services.watcherState?.(repository.id) ?? 'stopped' })),
  }));

  // ---------------------------------------------------------------------------
  // Phase 10b §3.6: automation task API.
  // ---------------------------------------------------------------------------
  function parseCronOrThrow(expression: string): void {
    try { parseCron(expression); }
    catch { throw new ApiError(400, 'VALIDATION_FAILED', 'Invalid cron expression'); }
  }
  function computeNextRunAt(cron: string, enabled: boolean, now: Date): string | null {
    if (!enabled) return null;
    return nextRuns(cron, now, 1)[0] ?? null;
  }
  function taskOr404(id: string): Task {
    const task = taskStore.getTask(id);
    if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', 'Task not found');
    return task;
  }
  function toTaskRun(row: ReturnType<TaskStore['getRun']> & object): TaskRun {
    return {
      id: row.id, taskId: row.taskId, trigger: row.trigger, status: row.status,
      startedAt: row.startedAt, finishedAt: row.finishedAt, exitCode: row.exitCode,
      commitHash: row.commitHash, error: row.error, logTail: readLogTail(row.logPath),
    };
  }

  app.get('/api/tasks', async request => {
    const query = z.object({ repoId: idSchema.optional(), type: TaskTypeSchema.optional() }).parse(request.query);
    let tasks = taskStore.listTasks(query.repoId);
    if (query.type) tasks = tasks.filter(task => (task.type ?? 'schedule') === query.type);
    return tasks;
  });
  app.post('/api/tasks', async (request, reply) => {
    const body = CreateTaskBodySchema.parse(request.body);
    const type = body.type ?? 'schedule';
    if (type === 'schedule') parseCronOrThrow(body.cron!); // schema already required a non-empty cron
    const repository = services.registry.get(body.repoId);
    if (!repository) throw new ApiError(404, 'REPO_NOT_FOUND', 'Repository not found');
    if (repository.archived) throw new ApiError(410, 'REPO_ARCHIVED', 'Repository is archived');
    if (repository.type !== 'local') throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a local repository');
    // §3.4/§3.5: only agents detected on PATH may be the target of a new task.
    if (!isAgentAvailable(body.agent)) throw new ApiError(422, 'AGENT_NOT_FOUND', 'Agent is not installed');
    const now = new Date();
    const timestamp = now.toISOString();
    const isWatch = type === 'watch';
    const task: Task = {
      id: randomUUID(), name: body.name, repoId: body.repoId, agent: body.agent,
      prompt: body.prompt,
      cron: isWatch ? '' : body.cron!,
      templateId: isWatch ? null : body.templateId ?? null,
      enabled: body.enabled ?? true, archived: false,
      type,
      watchPattern: isWatch ? body.watchPattern! : null,
      watchActions: isWatch ? body.watchActions ?? ['add', 'modify'] : null,
      createdAt: timestamp, updatedAt: timestamp,
      nextRunAt: isWatch ? null : computeNextRunAt(body.cron!, body.enabled ?? true, now),
    };
    taskStore.insertTask(task);
    return reply.code(201).send(task);
  });
  app.patch('/api/tasks/:id', async request => {
    const task = taskOr404((request.params as { id: string }).id);
    const body = UpdateTaskBodySchema.parse(request.body);
    // Phase 16 §3.6: field sets are type-bound.
    if ((task.type ?? 'schedule') === 'watch') {
      if (body.cron !== undefined) throw new ApiError(400, 'VALIDATION_FAILED', 'Watch tasks have no cron');
    } else if (body.watchPattern !== undefined || body.watchActions !== undefined) {
      throw new ApiError(400, 'VALIDATION_FAILED', 'Schedule tasks cannot set watch fields');
    }
    if (body.cron !== undefined) parseCronOrThrow(body.cron);
    // §3.4: only switching to a different agent is checked (same-value / no agent change never blocks).
    if (body.agent !== undefined && body.agent !== task.agent && !isAgentAvailable(body.agent)) {
      throw new ApiError(422, 'AGENT_NOT_FOUND', 'Agent is not installed');
    }
    // §3.3: archiving a running task is refused; the task is left untouched.
    if (body.archived === true && !task.archived && taskRunner.isRunning(task.id)) {
      throw new ApiError(409, 'TASK_RUNNING', 'Task is running');
    }
    const now = new Date();
    const next: Task = { ...task, ...body, updatedAt: now.toISOString() };
    const cronChanged = body.cron !== undefined && body.cron !== task.cron;
    const enabledChanged = body.enabled !== undefined && body.enabled !== task.enabled;
    // §3.3 nextRunAt rules, evaluated on the final state (watch tasks: always null):
    if ((next.type ?? 'schedule') === 'watch') {
      next.nextRunAt = null;
    } else if (next.archived) {
      next.nextRunAt = null;
    } else if ((task.archived && !next.archived) || cronChanged || enabledChanged) {
      next.nextRunAt = computeNextRunAt(next.cron, next.enabled, now);
    } else {
      next.nextRunAt = task.nextRunAt;
    }
    taskStore.updateTask(next);
    return next;
  });
  app.delete('/api/tasks/:id', async (request, reply) => {
    const task = taskOr404((request.params as { id: string }).id);
    // §3.5 delete-while-running: kill → mark failed TASK_DELETED + emit → delete rows.
    taskRunner.cancelForDelete(task);
    taskStore.deleteTask(task.id);
    return reply.code(204).send();
  });
  app.post('/api/tasks/:id/run', async (request, reply) => {
    const task = taskOr404((request.params as { id: string }).id);
    // §3.5 order: 404 → 410 TASK_ARCHIVED → 409 TASK_RUNNING → repo 404/410/422 → agent 422.
    if (task.archived) throw new ApiError(410, 'TASK_ARCHIVED', 'Task is archived');
    if (taskRunner.isRunning(task.id)) throw new ApiError(409, 'TASK_RUNNING', 'Task is already running');
    const repository = services.registry.get(task.repoId);
    if (!repository) throw new ApiError(404, 'REPO_NOT_FOUND', 'Repository not found');
    if (repository.archived) throw new ApiError(410, 'REPO_ARCHIVED', 'Repository is archived');
    if (repository.type !== 'local' || !repository.path) throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a local repository');
    if (!isAgentAvailable(task.agent)) throw new ApiError(422, 'AGENT_NOT_FOUND', 'Agent is not installed');
    const runId = taskRunner.startRun(task, 'manual');
    return reply.code(202).send({ runId });
  });
  app.get('/api/tasks/:id/runs', async request => {
    const task = taskOr404((request.params as { id: string }).id);
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(request.query);
    return taskStore.listRuns(task.id, query.limit).map(row => toTaskRun(row));
  });

  // Phase 13 §3.2.1: single-run detail (log window read; read-only).
  app.get('/api/tasks/:id/runs/:runId', async request => {
    const task = taskOr404((request.params as { id: string }).id);
    const runId = (request.params as { runId: string }).runId;
    const row = taskStore.getRun(runId);
    if (!row || row.taskId !== task.id) throw new ApiError(404, 'RUN_NOT_FOUND', 'Run not found');
    const detail = readLogDetail(row.logPath);
    return {
      ...toTaskRun(row),
      taskName: task.name,
      log: detail.log,
      logTruncated: detail.logTruncated,
    };
  });

  // Phase 13 §3.2.2: cancel one run (SIGTERM→SIGKILL async; orphans finalized too).
  app.post('/api/tasks/:id/runs/:runId/cancel', async request => {
    const task = taskOr404((request.params as { id: string }).id);
    const runId = (request.params as { runId: string }).runId;
    const cancelled = taskRunner.cancelRun(task, runId);
    if (!cancelled) {
      const row = taskStore.getRun(runId);
      if (!row || row.taskId !== task.id) throw new ApiError(404, 'RUN_NOT_FOUND', 'Run not found');
      throw new ApiError(409, 'RUN_NOT_RUNNING', 'Run is not running');
    }
    return { runId, status: 'failed', error: 'CANCELLED_BY_USER' };
  });
  app.get('/api/tasks/templates', async () => listTemplates());
  app.get('/api/tasks/agents', async () => listAgents());
  app.get('/api/tasks/cron/preview', async request => {
    const query = z.object({
      cron: z.string().min(1),
      count: z.coerce.number().int().min(1).max(10).default(3),
    }).parse(request.query);
    parseCronOrThrow(query.cron);
    return { next: nextRuns(query.cron, new Date(), query.count) };
  });

  // Phase 12 §3.2: global search + dashboard overview (read-only).
  registerOverviewRoutes(app, services, taskStore);

  // Phase 7 webhook intake: encapsulated scope (raw buffer parser + 1MB limit
  // live only here), Host/Origin exempt via security.ts, secret management.
  registerWebhookRoutes(app, { store: services.store, registry: services.registry, secrets: webhookSecrets, deliveries: webhookDeliveries });

  // Phase 10a: mirror status / manual sync (202, idempotent while syncing).
  // Exposed for tests that need to drive the same manager the routes use.
  (app as unknown as { mirrorManager: MirrorManager }).mirrorManager = mirrorManager;
  app.get('/api/repos/:id/mirror', async request => {
    const repository = repo((request.params as { id: string }).id);
    const mirror = mirrorManager.status(repository.id);
    return mirror.status === 'error'
      ? { status: mirror.status, lastSyncedAt: mirror.lastSyncedAt, message: mirror.message }
      : { status: mirror.status, lastSyncedAt: mirror.lastSyncedAt };
  });
  app.post('/api/repos/:id/mirror/sync', async (request, reply) => {
    const repository = repo((request.params as { id: string }).id);
    if (repository.type === 'local') throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Not a cloud repository');
    if (!repository.remoteUrl) throw new ApiError(422, 'PATH_NOT_ALLOWED', 'Missing remote URL');
    const mirror = mirrorManager.sync(repository.id, repository.remoteUrl);
    return reply.code(202).send({ status: mirror.status, lastSyncedAt: mirror.lastSyncedAt });
  });

  // Phase 10a §3.3: GitHub star detection with the stored PAT.
  app.get('/api/github/starred', async request => {
    const { owner, repo: repoName } = z.object({ owner: z.string().min(1), repo: z.string().min(1) }).parse(request.query);
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repoName)) throw new ApiError(400, 'VALIDATION_FAILED', 'owner/repo contain invalid characters');
    let token: string | null;
    try { token = await credentials.getTokenForPlatform('github'); }
    catch (error) { if (error instanceof TokenStoreUnavailable) return { starred: null, reason: 'TOKEN_STORE_UNAVAILABLE' }; throw error; }
    try {
      return await checkStarred(transport, token, owner, repoName);
    } catch (error) {
      if ((error as Error).message === 'VALIDATION_FAILED') throw new ApiError(400, 'VALIDATION_FAILED', 'owner/repo contain invalid characters');
      return { starred: null, reason: 'UPSTREAM_ERROR' };
    }
  });
  app.get('/api/webhook/config', async () => webhookConfigResponse(webhookSecrets));

  // Phase 13 §3.2.4: delivery history (read-only GET + clear-all DELETE).
  const deliveriesQuery = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    platform: z.enum(['github', 'gitlab']).optional(),
    outcome: z.enum(['accepted', 'ignored', 'unmatched', 'invalid_signature', 'invalid_payload', 'secret_unconfigured']).optional(),
  });
  app.get('/api/webhook/deliveries', async request => {
    const query = deliveriesQuery.parse(request.query);
    return webhookDeliveries.list({
      limit: query.limit,
      platform: query.platform as WebhookDeliveryPlatform | undefined,
      outcome: query.outcome as WebhookDeliveryOutcome | undefined,
    });
  });
  app.delete('/api/webhook/deliveries', async (_request, reply) => {
    webhookDeliveries.clear();
    return reply.code(204).send();
  });

  // Phase 16 §3.6: automation settings (toggles + sync interval).
  const automationSettings = services.automationSettings ?? new AutomationSettingsStore(services.store.database);
  app.get('/api/automation/settings', async () => automationSettings.get());
  app.patch('/api/automation/settings', async request => {
    const body = UpdateAutomationSettingsBodySchema.parse(request.body);
    const next = automationSettings.update(body);
    services.onAutomationSettingsChanged?.(next);
    return next;
  });
  app.post('/api/webhook/secret/rotate', async (_request, reply) => {
    let secret: string;
    try { secret = await webhookSecrets.rotate(); }
    catch (error) { if (error instanceof TokenStoreUnavailable) throw new ApiError(503, 'TOKEN_STORE_UNAVAILABLE', 'Token store is unavailable'); throw error; }
    // The one contract-sanctioned plaintext response; the old secret is now
    // dead and every platform hook must be updated by the user.
    return reply.code(201).send({ secret });
  });

  if (services.frontendDist && fs.existsSync(path.join(services.frontendDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: services.frontendDist, index: ['index.html'] });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) return reply.type('text/html; charset=utf-8').send(fs.createReadStream(path.join(services.frontendDist!, 'index.html')));
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    });
  }
  return app;
}

export async function listenServer(app: FastifyInstance, port = 6500): Promise<void> {
  try { await app.listen({ host: '127.0.0.1', port }); }
  catch (error) { throw new Error(`Unable to listen on 127.0.0.1:${port}; run repo-watch status (${(error as Error).message})`); }
}
