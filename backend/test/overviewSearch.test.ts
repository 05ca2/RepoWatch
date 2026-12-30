import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '../src/http/server';
import { AppDatabase } from '../src/store/db';
import { EventStore } from '../src/store/eventStore';
import { Registry } from '../src/registry';
import { FileTokenStore } from '../src/secrets/fileTokenStore';
import { TaskStore } from '../src/tasks/taskStore';
import { temporaryDirectory, createRepository } from './helpers';
import { OverviewStatsSchema, SearchResponseSchema } from '@repo-watch/shared';
import type { Event } from '@repo-watch/shared';

let home: string;
let db: AppDatabase;
let events: EventStore;
let registry: Registry;
let taskStore: TaskStore;
let app: FastifyInstance;
const cleanups: (() => void)[] = [];
const repoDirs: string[] = [];

/** Fixed server-local time used by the endpoints under test (via injected NOW). */
const FIXED_NOW = new Date(2026, 11, 24, 12, 0, 0); // local 2026-12-24 12:00

beforeEach(async () => {
  home = await temporaryDirectory();
  db = new AppDatabase(path.join(home, 'events.db'));
  events = new EventStore(db, path.join(home, 'events.jsonl'));
  registry = new Registry(db, path.join(home, 'config.json'));
  taskStore = new TaskStore(db);
  const repoDir = await createRepository();
  repoDirs.push(repoDir);
  const { repository: _firstRepo } = await registry.registerLocal({ type: 'local', path: repoDir });
  void _firstRepo;
  app = await createServer({
    store: events, registry, configFile: path.join(home, 'config.json'),
    tokenStore: new FileTokenStore(home), taskStore,
    now: () => FIXED_NOW, // freeze the server clock for deterministic windows
  });
  cleanups.push(() => {
    void app.close();
    events.close();
    fs.rmSync(home, { recursive: true, force: true });
    for (const dir of repoDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await new Promise(resolve => setTimeout(resolve, 10));
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: '127.0.0.1:6500' } });

function localDateKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

let seqCounter = 0;
/** Persist an event directly (bypasses SSE queue; category/action/detail consistent). */
async function addEvent(overrides: {
  repoId: string; timestamp: string; category: Event['category']; action: Event['action'];
  filePath?: string; detail: Event['detail'];
}): Promise<Event> {
  seqCounter += 1;
  const event: Event = {
    id: crypto.randomUUID(),
    repoId: overrides.repoId,
    seq: seqCounter,
    timestamp: overrides.timestamp,
    category: overrides.category,
    action: overrides.action,
    filePath: overrides.filePath,
    source: 'local-fs',
    detail: overrides.detail,
  };
  db.insert(event);
  return event;
}

function isoLocal(date: Date): string { return date.toISOString(); }

function dayAt(monthDay: number, hour = 12): Date {
  // December 2026 local days for the fixed-now window.
  return new Date(2026, 11, monthDay, hour, 0, 0);
}

describe('Phase 12 §3.2.2 GET /api/stats/overview', () => {
  it('empty store: default days=30, 30 zero days ending today, zero totals, no topRepos', async () => {
    const response = await get('/api/stats/overview');
    expect(response.statusCode).toBe(200);
    const body = OverviewStatsSchema.parse(response.json());
    expect(body.days).toBe(30);
    expect(body.daily).toHaveLength(30);
    expect(body.daily.every(day => day.count === 0)).toBe(true);
    const today = localDateKey(FIXED_NOW);
    expect(body.daily[body.daily.length - 1]).toEqual({ date: today, count: 0 });
    expect(body.daily[0].date).toBe(localDateKey(new Date(2026, 10, 25))); // 29 days before today
    expect(body.totals).toEqual({ total: 0, file: 0, git: 0, cloud: 0, task: 0 });
    expect(body.topRepos).toEqual([]);
  });

  it('window boundary: pre-window events count in totals but not daily; zero fill; totals === sum of categories', async () => {
    const { repository } = await registry.registerLocal({ type: 'local', path: await createRepository() });
    repoDirs.push((registry.get(repository.id) as { path: string }).path);
    // In-window (2026-12-24, today): 2 file events
    await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(24, 1)), category: 'file', action: 'add', filePath: 'a.md', detail: { action: 'add', sizeBytes: 1, isBinary: false } });
    await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(24, 23)), category: 'file', action: 'modify', filePath: 'b.md', detail: { action: 'modify', sizeBytes: 2, isBinary: false } });
    // In-window (2026-12-01, 30-day window starts 2026-11-25): 1 git
    await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(1, 10)), category: 'git', action: 'commit', detail: { action: 'commit', commitHash: 'a'.repeat(40), message: 'm', author: 'a', branch: 'main', filesChanged: 1, insertions: 1, deletions: 0 } });
    // BEFORE window (2026-11-24): counts in totals, not daily
    await addEvent({ repoId: repository.id, timestamp: isoLocal(new Date(2026, 10, 24, 9, 0, 0)), category: 'cloud', action: 'cloud_push', detail: { action: 'cloud_push', ref: 'main', beforeHash: 'b'.repeat(40), afterHash: 'c'.repeat(40), commitCount: 1, pusher: 'p' } });

    const body = OverviewStatsSchema.parse((await get('/api/stats/overview')).json());
    expect(body.daily).toHaveLength(30);
    expect(body.daily.find(day => day.date === '2026-12-24')!.count).toBe(2);
    expect(body.daily.find(day => day.date === '2026-12-01')!.count).toBe(1);
    expect(body.daily.find(day => day.date === '2026-11-24')).toBeUndefined(); // outside window
    expect(body.daily.every(day => day.count >= 0)).toBe(true);
    expect(body.totals).toEqual({ total: 4, file: 2, git: 1, cloud: 1, task: 0 });
    expect(body.totals.total).toBe(body.totals.file + body.totals.git + body.totals.cloud + body.totals.task);
    expect(body.topRepos).toEqual([{ repoId: repository.id, name: path.basename((registry.get(repository.id) as { path: string }).path), count: 4 }]);
  });

  it('topRepos: count DESC, ties by name asc then repoId asc, truncated to 5, archived included, ghost repo name falls back to repoId inside top 5', async () => {
    // 6 named repos with counts 6,4,3,2,2,1 plus a ghost (unknown repoId) with 5.
    const counts = [6, 4, 3, 2, 2, 1];
    const namesByCount: Record<number, string[]> = {};
    for (const count of counts) {
      const dir = await createRepository();
      repoDirs.push(dir);
      const { repository } = await registry.registerLocal({ type: 'local', path: dir });
      (namesByCount[count] ??= []).push(repository.id);
      for (let i = 0; i < count; i++) {
        await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(24)), category: 'file', action: 'add', filePath: `f${i}.md`, detail: { action: 'add', sizeBytes: 1, isBinary: false } });
      }
    }
    // ghost repo (no row in repos table) with a count that lands inside the top 5.
    const ghostId = crypto.randomUUID();
    for (let i = 0; i < 5; i++) {
      await addEvent({ repoId: ghostId, timestamp: isoLocal(dayAt(24)), category: 'cloud', action: 'cloud_push', detail: { action: 'cloud_push', ref: 'main', beforeHash: 'b'.repeat(40), afterHash: 'c'.repeat(40), commitCount: 1, pusher: 'p' } });
    }
    // archived repo with count 1 (cut off below top 5) still counted in totals.
    const archivedDir = await createRepository();
    repoDirs.push(archivedDir);
    const { repository: archivedRepo } = await registry.registerLocal({ type: 'local', path: archivedDir });
    await addEvent({ repoId: archivedRepo.id, timestamp: isoLocal(dayAt(24)), category: 'task', action: 'task_run', detail: { action: 'task_run', taskId: crypto.randomUUID(), taskName: 't', runId: crypto.randomUUID(), status: 'failed', commitHash: null, exitCode: 1 } });
    registry.archive(archivedRepo.id);

    const body = OverviewStatsSchema.parse((await get('/api/stats/overview')).json());
    expect(body.topRepos).toHaveLength(5);
    expect(body.topRepos.map(repo => repo.count)).toEqual([6, 5, 4, 3, 2]);
    // ghost repo IS inside the top 5 with its name falling back to the repoId string.
    const ghostEntry = body.topRepos.find(repo => repo.repoId === ghostId)!;
    expect(ghostEntry).toBeTruthy();
    expect(ghostEntry.count).toBe(5);
    expect(ghostEntry.name).toBe(ghostId);
    // first repo is the count-6 one
    expect(body.topRepos[0].count).toBe(6);
    expect(body.topRepos.every(repo => repo.count > 0)).toBe(true);
    expect(body.topRepos.find(repo => repo.repoId === archivedRepo.id)).toBeUndefined(); // count 1 cut off
    // totals include archived + ghost events
    expect(body.totals.total).toBe(6 + 4 + 3 + 2 + 2 + 1 + 5 + 1);
    expect(body.totals.task).toBe(1);
    expect(body.totals.cloud).toBe(5);
  });

  it('topRepos tie-break 3rd key: identical count AND identical name → repoId ascending', async () => {
    // Two repos forced to the SAME name and SAME count; only repoId differs.
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const dir = await createRepository();
      repoDirs.push(dir);
      const { repository } = await registry.registerLocal({ type: 'local', path: dir });
      ids.push(repository.id);
      const stored = registry.get(repository.id)!;
      stored.name = 'twin-repo';
      db.saveRepo(stored);
      await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(24)), category: 'file', action: 'add', detail: { action: 'add', sizeBytes: 1, isBinary: false } });
    }
    ids.sort((a, b) => a.localeCompare(b));
    const body = OverviewStatsSchema.parse((await get('/api/stats/overview')).json());
    expect(body.topRepos).toHaveLength(2);
    expect(body.topRepos.map(repo => repo.repoId)).toEqual(ids); // repoId asc for full ties
    expect(body.topRepos.map(repo => repo.count)).toEqual([1, 1]);
    expect(body.topRepos.map(repo => repo.name)).toEqual(['twin-repo', 'twin-repo']);
  });

  it('days=7 and days=90 take effect; invalid days → 400 VALIDATION_FAILED', async () => {
    for (const days of [7, 90]) {
      const body = OverviewStatsSchema.parse((await get(`/api/stats/overview?days=${days}`)).json());
      expect(body.days).toBe(days);
      expect(body.daily).toHaveLength(days);
    }
    for (const bad of ['0', '6', '91', 'abc', '7.5', '-7']) {
      const response = await get(`/api/stats/overview?days=${bad}`);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_FAILED');
    }
    // default is 30
    expect(OverviewStatsSchema.parse((await get('/api/stats/overview')).json()).daily).toHaveLength(30);
  });
});

describe('Phase 12 §3.2.1 GET /api/search', () => {
  it('invalid q / limit → 400 VALIDATION_FAILED', async () => {
    for (const query of ['', 'q=%20%20', 'q=' + 'x'.repeat(101), 'q=ok&limit=0', 'q=ok&limit=21', 'q=ok&limit=abc']) {
      const response = await get(`/api/search?${query}`);
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_FAILED');
    }
    const missing = await get('/api/search');
    expect(missing.statusCode).toBe(400);
  });

  it('matches repos by name/path/remoteUrl case-insensitively (archived included), tasks by name/prompt, events by action/file_path/detail with seq DESC truncation', async () => {
    const { repository: alpha } = await registry.registerLocal({ type: 'local', path: await createRepository() });
    repoDirs.push((registry.get(alpha.id) as { path: string }).path);
    // rename-matchable repo name via config rewrite
    const alphaStored = registry.get(alpha.id)!;
    alphaStored.name = 'AlphaWatch';
    db.saveRepo(alphaStored);
    // archived repo also searchable
    const archivedDir = await createRepository();
    repoDirs.push(archivedDir);
    const { repository: archived } = await registry.registerLocal({ type: 'local', path: archivedDir });
    const archivedStored = registry.get(archived.id)!;
    archivedStored.name = 'ArchivedAlpha';
    db.saveRepo(archivedStored);
    registry.archive(archived.id);

    // tasks matching by name and prompt
    taskStore.insertTask({ id: crypto.randomUUID(), name: 'AlphaNews', repoId: alpha.id, agent: 'pi', prompt: '写今日 alpha 报告', cron: '0 8 * * *', templateId: null, enabled: true, archived: false, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', nextRunAt: null });
    taskStore.insertTask({ id: crypto.randomUUID(), name: 'other', repoId: alpha.id, agent: 'pi', prompt: 'includes ALPHA inside', cron: '0 9 * * *', templateId: null, enabled: true, archived: false, createdAt: '2026-12-02T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z', nextRunAt: null });
    taskStore.insertTask({ id: crypto.randomUUID(), name: 'unrelated', repoId: alpha.id, agent: 'pi', prompt: 'nothing here', cron: '0 9 * * *', templateId: null, enabled: true, archived: false, createdAt: '2026-12-03T00:00:00.000Z', updatedAt: '2026-12-03T00:00:00.000Z', nextRunAt: null });

    // events: several matching, seq DESC order
    await addEvent({ repoId: alpha.id, timestamp: isoLocal(dayAt(24, 1)), category: 'file', action: 'add', filePath: 'alpha-readme.md', detail: { action: 'add', sizeBytes: 1, isBinary: false } });
    await addEvent({ repoId: alpha.id, timestamp: isoLocal(dayAt(24, 2)), category: 'git', action: 'commit', detail: { action: 'commit', commitHash: 'a'.repeat(40), message: 'ALPHA change', author: 'x', branch: 'main', filesChanged: 1, insertions: 1, deletions: 0 } });
    await addEvent({ repoId: alpha.id, timestamp: isoLocal(dayAt(24, 3)), category: 'file', action: 'modify', filePath: 'beta.md', detail: { action: 'modify', sizeBytes: 3, isBinary: false } });
    seqCounter += 1;
    db.insert({ id: crypto.randomUUID(), repoId: alpha.id, seq: seqCounter, timestamp: isoLocal(dayAt(24, 4)), category: 'file', action: 'add', filePath: 'z.md', source: 'local-fs', detail: { action: 'add', sizeBytes: 1, isBinary: false } }); // non-matching, newest

    const body = SearchResponseSchema.parse((await get('/api/search?q=alpha')).json());
    expect(body.query).toBe('alpha');
    expect(body.repos.map(repo => repo.name)).toEqual(['AlphaWatch', 'ArchivedAlpha']); // registry order incl archived
    expect(body.tasks.map(task => task.name)).toEqual(['AlphaNews', 'other']); // createdAt ASC
    expect(body.events).toHaveLength(2);
    expect(body.events[0].seq).toBeGreaterThan(body.events[1].seq); // seq DESC
    expect(body.events.every(event => JSON.stringify(event).toLowerCase().includes('alpha'))).toBe(true);
  });

  it('% and _ are literal substrings (no wildcard expansion); query is trimmed', async () => {
    const { repository } = await registry.registerLocal({ type: 'local', path: await createRepository() });
    repoDirs.push((registry.get(repository.id) as { path: string }).path);
    const stored = registry.get(repository.id)!;
    stored.name = '100%_done repo';
    db.saveRepo(stored);
    await addEvent({ repoId: repository.id, timestamp: isoLocal(dayAt(24)), category: 'file', action: 'add', filePath: 'a%b_c.md', detail: { action: 'add', sizeBytes: 1, isBinary: false } });
    // Another repo whose name contains chars %/_ would match — make sure it does NOT match a bare '%' query... it does (literal substring). Instead verify: '%' matches both literal-containing names only.
    const otherDir = await createRepository();
    repoDirs.push(otherDir);
    const { repository: other } = await registry.registerLocal({ type: 'local', path: otherDir });
    const otherStored = registry.get(other.id)!;
    otherStored.name = 'plainrepo';
    db.saveRepo(otherStored);

    const rawPercent = await get('/api/search?q=%25');
    const percent = SearchResponseSchema.parse(rawPercent.json());
    expect(percent.repos.map(repo => repo.name)).toEqual(['100%_done repo']); // plainrepo has no %, not matched
    // '_' is literal too: every temp repo path contains '_' so all 3 match (name/path match);
    // the renamed repo matches by NAME, plainrepo only by its temp PATH.
    const underscore = SearchResponseSchema.parse((await get('/api/search?q=_')).json());
    expect(underscore.repos).toHaveLength(3);
    expect(underscore.repos.map(repo => repo.name)).toContain('100%_done repo');
    expect(underscore.repos.map(repo => repo.name)).toContain('plainrepo');
    // literal 'b_c' matches the event file path only via literal chars
    const literal = SearchResponseSchema.parse((await get(`/api/search?q=${encodeURIComponent('b_c')}`)).json());
    expect(literal.events).toHaveLength(1);
    expect(literal.repos).toHaveLength(0);

    // query is trimmed in the response
    const spaced = SearchResponseSchema.parse((await get('/api/search?q=%20%20alpha%20%20')).json());
    void spaced;
    const trimmedRes = SearchResponseSchema.parse((await get(`/api/search?q=${encodeURIComponent('  plainrepo  ')}`)).json());
    expect(trimmedRes.query).toBe('plainrepo');
    expect(trimmedRes.repos.map(repo => repo.name)).toEqual(['plainrepo']);
  });

  it('response validates against SearchResponseSchema and query is the trimmed value', async () => {
    const body = SearchResponseSchema.parse((await get('/api/search?q=zzzznothing')).json());
    expect(body.query).toBe('zzzznothing');
    expect(body.repos).toEqual([]);
    expect(body.tasks).toEqual([]);
    expect(body.events).toEqual([]);
  });
});

describe('Phase 12 default createServer (no taskStore injected) still serves /api/search', () => {
  it('GET /api/search works without explicit taskStore (no 500 from a missing default)', async () => {
    const dir = await createRepository();
    repoDirs.push(dir);
    const localHome = await temporaryDirectory();
    const localDb = new AppDatabase(path.join(localHome, 'events.db'));
    const localEvents = new EventStore(localDb, path.join(localHome, 'events.jsonl'));
    const localRegistry = new Registry(localDb, path.join(localHome, 'config.json'));
    const { repository } = await localRegistry.registerLocal({ type: 'local', path: dir });
    // Deliberately omit taskStore from services.
    const bareApp = await createServer({
      store: localEvents, registry: localRegistry, configFile: path.join(localHome, 'config.json'),
      tokenStore: new FileTokenStore(localHome),
    });
    try {
      const response = await bareApp.inject({ method: 'GET', url: '/api/search?q=' + encodeURIComponent(path.basename(dir)), headers: { host: '127.0.0.1:6500' } });
      expect(response.statusCode).toBe(200);
      const body = SearchResponseSchema.parse(response.json());
      expect(body.repos.map(repo => repo.id)).toContain(repository.id);
      expect(body.tasks).toEqual([]);
      const overview = await bareApp.inject({ method: 'GET', url: '/api/stats/overview', headers: { host: '127.0.0.1:6500' } });
      expect(overview.statusCode).toBe(200);
    } finally {
      await bareApp.close();
      localEvents.close();
      fs.rmSync(localHome, { recursive: true, force: true });
    }
  });
});
